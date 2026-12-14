use super::{
    protocol::{self, McpBridgeRequest, McpBridgeResponse},
    session::{
        BridgeSink, ClaimError, Revision, SessionManager, SharedToolResolver, ToolCallClaim,
        ToolCallLife,
    },
};
use serde_json::{json, Value};
use std::any::Any;
use std::{
    io::{Read, Write},
    net::TcpStream,
    sync::{mpsc, Arc},
    time::Duration,
};

impl BridgeSink for mpsc::Sender<McpBridgeRequest> {
    fn send(&self, request: McpBridgeRequest) -> Result<(), String> {
        mpsc::Sender::send(self, request).map_err(|e| e.to_string())
    }
}

struct Fixture {
    manager: Arc<SessionManager>,
    session_id: String,
    host: String,
    path: String,
    token: String,
    receiver: Arc<std::sync::Mutex<mpsc::Receiver<McpBridgeRequest>>>,
}

struct Reply {
    status: u16,
    headers: String,
    body: Vec<u8>,
}
impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
    fn assert_status(&self, status: u16) {
        assert_eq!(self.status, status, "{}", self.headers);
        assert!(!self
            .headers
            .to_ascii_lowercase()
            .contains("access-control-"));
    }
}

fn session_catalog() -> protocol::SessionCatalog {
    serde_json::from_value(json!({"legacy":false,"tools":[
        {"name":"get_document","deadline":"readCompute"},
        {"name":"render","deadline":"render"},
        {"name":"insert_structures","deadline":"requestWrite"}
    ]}))
    .unwrap()
}

impl Fixture {
    async fn new(timeout: Option<Duration>) -> Self {
        let manager = Arc::new(SessionManager::with_timeout(timeout));
        let (sender, receiver) = mpsc::channel();
        let opened = manager
            .open_catalog(
                "org.chemdraft.assistant".into(),
                "Assistant".into(),
                session_catalog(),
                Arc::new(sender),
            )
            .unwrap();
        let (url, token) = manager.credentials(&opened.session_id).unwrap();
        assert_eq!(opened.session_id.len(), 32);
        assert_eq!(token.len(), 64);
        assert_eq!(opened.server_name, "chemdraft");
        let parts = url
            .strip_prefix("http://")
            .unwrap()
            .split_once('/')
            .unwrap();
        Self {
            manager,
            session_id: opened.session_id,
            host: parts.0.into(),
            path: format!("/{}", parts.1),
            token,
            receiver: Arc::new(std::sync::Mutex::new(receiver)),
        }
    }

    fn raw(&self, method: &str, extra: &str, body: &str) -> String {
        format!("{method} {} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra}\r\n{body}", self.path, self.host, self.token, body.len())
    }

    async fn send(&self, raw: String) -> Reply {
        send(self.host.clone(), raw).await
    }
    async fn call(&self, value: Value) -> Reply {
        self.send(self.raw(
            "POST",
            &format!("Mcp-Session-Id: {}\r\n", self.session_id),
            &value.to_string(),
        ))
        .await
    }
    async fn initialize(&self) -> Reply {
        self.send(self.raw("POST", "", &json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}).to_string())).await
    }
    async fn receive(&self) -> McpBridgeRequest {
        let receiver = self.receiver.clone();
        tokio::task::spawn_blocking(move || {
            receiver
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(3))
                .unwrap()
        })
        .await
        .unwrap()
    }
    fn start_call(&self, id: u64, name: &str) -> tokio::task::JoinHandle<Reply> {
        let raw = self.raw("POST", &format!("Mcp-Session-Id: {}\r\n", self.session_id), &json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":name,"arguments":{}}}).to_string());
        let host = self.host.clone();
        tokio::spawn(send(host, raw))
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.manager.shutdown();
    }
}

async fn send(host: String, raw: String) -> Reply {
    send_with_read_timeout(host, raw, Duration::from_secs(5)).await
}

async fn assert_listener_closed(host: &str) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if tokio::net::TcpStream::connect(host).await.is_err() {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "listener was still accepting connections after close"
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

async fn send_with_read_timeout(host: String, raw: String, read_timeout: Duration) -> Reply {
    tokio::task::spawn_blocking(move || {
        let mut socket = TcpStream::connect(host).unwrap();
        socket.set_read_timeout(Some(read_timeout)).unwrap();
        socket
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        // A rejected large request may close while the sender is still writing.
        let _ = socket.write_all(raw.as_bytes());
        let mut bytes = Vec::new();
        match socket.read_to_end(&mut bytes) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset && !bytes.is_empty() => {}
            Err(e) => panic!("HTTP read: {e}"),
        }
        let boundary = bytes
            .windows(4)
            .position(|b| b == b"\r\n\r\n")
            .expect("HTTP header terminator");
        let headers = String::from_utf8(bytes[..boundary].to_vec()).unwrap();
        let status = headers.split_whitespace().nth(1).unwrap().parse().unwrap();
        let reply = Reply {
            status,
            headers,
            body: bytes[boundary + 4..].to_vec(),
        };
        assert!(!reply
            .headers
            .to_ascii_lowercase()
            .contains("access-control-"));
        reply
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn initialize_shape_session_echo_versions_and_notifications() {
    for version in ["2025-06-18", "2025-03-26", "2024-11-05", "future-version"] {
        let f = Fixture::new(None).await;
        let reply = f.send(f.raw("POST", "", &json!({"jsonrpc":"2.0","id":"init","method":"initialize","params":{"protocolVersion":version}}).to_string())).await;
        reply.assert_status(200);
        assert!(reply
            .headers
            .to_ascii_lowercase()
            .contains(&format!("mcp-session-id: {}", f.session_id)));
        let value = reply.json();
        assert_eq!(value["id"], "init");
        assert_eq!(
            value["result"]["protocolVersion"],
            if version == "future-version" {
                "2025-06-18"
            } else {
                version
            }
        );
        assert_eq!(value["result"]["serverInfo"]["name"], "chemdraft");
        assert!(value["result"]["serverInfo"]["version"].is_string());
        assert_eq!(value["result"]["capabilities"]["tools"], json!({}));
        assert!(value["result"]["instructions"].is_string());
        for method in ["notifications/initialized", "notifications/other"] {
            let reply = f.call(json!({"jsonrpc":"2.0","method":method})).await;
            reply.assert_status(202);
            assert!(reply.body.is_empty());
        }
        let reply = f
            .call(json!({"jsonrpc":"2.0","id":2,"method":"ping"}))
            .await;
        assert_eq!(reply.json(), json!({"jsonrpc":"2.0","id":2,"result":{}}));
    }
}

#[tokio::test]
async fn http_methods_paths_authentication_host_origin_and_no_cors() {
    let f = Fixture::new(None).await;
    let body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#;
    for method in ["GET", "DELETE", "OPTIONS", "PUT"] {
        let reply = f.send(f.raw(method, "", body)).await;
        reply.assert_status(405);
        assert!(reply.headers.to_ascii_lowercase().contains("allow: post"));
    }
    for replacement in ["", "Bearer wrong", "Basic x"] {
        let raw = f
            .raw("POST", "", body)
            .replace(&format!("Bearer {}", f.token), replacement);
        let reply = f.send(raw).await;
        reply.assert_status(401);
        assert!(reply
            .headers
            .to_ascii_lowercase()
            .contains("www-authenticate: bearer"));
    }
    for index in [0, 63] {
        let mut wrong = f.token.as_bytes().to_vec();
        wrong[index] = if wrong[index] == b'a' { b'b' } else { b'a' };
        f.send(
            f.raw("POST", "", body)
                .replace(&f.token, std::str::from_utf8(&wrong).unwrap()),
        )
        .await
        .assert_status(401);
    }
    f.send(
        f.raw("POST", "", body)
            .replace(&format!("Authorization: Bearer {}\r\n", f.token), ""),
    )
    .await
    .assert_status(401);
    f.send(f.raw(
        "POST",
        &format!("Authorization: Bearer {}\r\n", f.token),
        body,
    ))
    .await
    .assert_status(401);
    for host in [
        "localhost:80",
        "evil.example",
        "127.0.0.1:1",
        "127.0.0.1.evil",
    ] {
        f.send(
            f.raw("POST", "", body)
                .replace(&format!("Host: {}", f.host), &format!("Host: {host}")),
        )
        .await
        .assert_status(403);
    }
    f.send(
        f.raw("POST", "", body)
            .replace(&format!("Host: {}\r\n", f.host), ""),
    )
    .await
    .assert_status(403);
    f.send(f.raw("POST", "Host: evil\r\n", body))
        .await
        .assert_status(403);
    f.send(
        f.raw("POST", "", body)
            .replacen(&f.path, &format!("http://evil{}", f.path), 1),
    )
    .await
    .assert_status(403);
    for origin in [
        "http://evil",
        "https://127.0.0.1.evil",
        "http://localhost@evil",
        "file://localhost",
        "http://127.0.0.1/",
        "http://[::1]evil",
        "http://[localhost]",
        "http://[127.0.0.1]",
        "http://localhost:bad",
        "null, http://evil",
    ] {
        f.send(f.raw("POST", &format!("Origin: {origin}\r\n"), body))
            .await
            .assert_status(403);
    }
    f.send(f.raw("POST", "Origin: null\r\nOrigin: http://evil\r\n", body))
        .await
        .assert_status(403);
    for origin in [
        "null",
        "http://127.0.0.1:3000",
        "http://127.0.0.2:3000",
        "http://localhost",
        "http://LOCALHOST:8080",
        "https://[::1]:1234",
    ] {
        let f = Fixture::new(None).await;
        f.send(f.raw("POST", &format!("Origin: {origin}\r\n"), body))
            .await
            .assert_status(200);
    }
    for path in ["/", "/mcp/no-such-session", "/mcp/a/b", "/mcp/"] {
        f.send(f.raw("POST", "", body).replacen(&f.path, path, 1))
            .await
            .assert_status(404);
    }
    f.send(
        f.raw("POST", "", body)
            .replacen(&f.path, &(f.path.clone() + "?x=1"), 1),
    )
    .await
    .assert_status(404);
}

/// The webview's own origins (macOS and Linux, then Windows) and other browser origins, none of
/// which an assistant CLI sends.
const BROWSER_ORIGINS: [&str; 7] = [
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "http://tauri.localhost:80",
    "https://evil.example",
    "chrome-extension://abcdefghijklmnop",
    "file://",
];

#[tokio::test]
async fn the_assistant_endpoint_refuses_browser_origins_and_preflights_with_valid_credentials() {
    let f = Fixture::new(None).await;
    f.initialize().await.assert_status(200);
    let ping = json!({"jsonrpc":"2.0","id":2,"method":"ping"}).to_string();
    let call = json!({"jsonrpc":"2.0","id":3,"method":"tools/call",
        "params":{"name":"get_document","arguments":{}}})
    .to_string();
    let session = format!("Mcp-Session-Id: {}\r\n", f.session_id);
    for origin in BROWSER_ORIGINS {
        for body in [&ping, &call] {
            // Every credential is valid; only the origin differs from the assistant's own request.
            f.send(f.raw("POST", &format!("{session}Origin: {origin}\r\n"), body))
                .await
                .assert_status(403);
        }
        // A CORS preflight, as a browser sends it before such a request, gets no CORS approval.
        let preflight = format!(
            "OPTIONS {} HTTP/1.1\r\nHost: {}\r\nOrigin: {origin}\r\nAccess-Control-Request-Method: POST\r\nAccess-Control-Request-Headers: authorization, content-type, mcp-session-id\r\n\r\n",
            f.path, f.host
        );
        let reply = f.send(preflight).await;
        reply.assert_status(405);
        assert!(reply.headers.to_ascii_lowercase().contains("allow: post"));
    }
    // No refused request reached the host.
    assert!(f.receiver.lock().unwrap().try_recv().is_err());
    // The same request without an origin, as the assistant sends it, is served.
    f.send(f.raw("POST", &session, &ping))
        .await
        .assert_status(200);
}

#[tokio::test]
async fn header_body_content_type_and_json_rpc_limits() {
    let f = Fixture::new(None).await;
    let body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#;
    {
        let f = Fixture::new(None).await;
        let raw = f.raw("POST", "X-Padding: \r\n", body);
        let header_bytes = raw.find("\r\n\r\n").unwrap() + 4;
        let raw = raw.replace(
            "X-Padding: \r\n",
            &format!("X-Padding: {}\r\n", "x".repeat(16 * 1024 - header_bytes)),
        );
        f.send(raw).await.assert_status(200);
    }
    {
        let f = Fixture::new(None).await;
        let body = body.to_owned() + &" ".repeat(protocol::BODY_LIMIT - body.len());
        f.send(f.raw("POST", "", &body)).await.assert_status(200);
    }
    f.send(f.raw(
        "POST",
        &format!("X-Large: {}\r\n", "x".repeat(16 * 1024)),
        body,
    ))
    .await
    .assert_status(431);
    f.send(f.raw("POST", "", body).replace(
        &format!("Content-Length: {}", body.len()),
        "Content-Length: 1048577",
    ))
    .await
    .assert_status(413);
    for content_type in ["text/plain", "application/jsonp", ""] {
        f.send(
            f.raw("POST", "", body)
                .replace("application/json", content_type),
        )
        .await
        .assert_status(415);
    }
    let chunk = " ".repeat(protocol::BODY_LIMIT + 1);
    let raw = f
        .raw("POST", "", "")
        .replace("Content-Length: 0\r\n", "Transfer-Encoding: chunked\r\n")
        + &format!("{:x}\r\n{}\r\n0\r\n\r\n", chunk.len(), chunk);
    f.send(raw).await.assert_status(413);
    for body in [
        "[]",
        "[{}]",
        "null",
        "1",
        "{}",
        r#"{"jsonrpc":"1.0","id":1,"method":"ping"}"#,
        r#"{"jsonrpc":"2.0","id":{},"method":"ping"}"#,
        r#"{"jsonrpc":"2.0","id":1,"method":"ping","params":1}"#,
    ] {
        let reply = f.send(f.raw("POST", "", body)).await;
        reply.assert_status(200);
        assert_eq!(reply.json()["error"]["code"], -32600);
    }
    let reply = f.send(f.raw("POST", "", "{")).await;
    assert_eq!(reply.json()["error"]["code"], -32700);
    f.initialize().await.assert_status(200);
    let ping = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
    f.send(f.raw("POST", "", ping)).await.assert_status(404);
    f.send(f.raw("POST", "Mcp-Session-Id: wrong\r\n", ping))
        .await
        .assert_status(404);
    f.send(f.raw(
        "POST",
        &format!(
            "Mcp-Session-Id: {}\r\nMCP-Protocol-Version: unknown\r\n",
            f.session_id
        ),
        ping,
    ))
    .await
    .assert_status(400);
    f.send(f.raw(
        "POST",
        &format!(
            "Mcp-Session-Id: {}\r\nMcp-Session-Id: {}\r\n",
            f.session_id, f.session_id
        ),
        ping,
    ))
    .await
    .assert_status(404);
    for version in protocol::VERSIONS {
        f.send(f.raw(
            "POST",
            &format!(
                "Mcp-Session-Id: {}\r\nMCP-Protocol-Version: {version}\r\n",
                f.session_id
            ),
            ping,
        ))
        .await
        .assert_status(200);
    }
    let reply = f
        .call(json!({"jsonrpc":"2.0","id":4,"method":"unknown"}))
        .await;
    assert_eq!(reply.json()["error"]["code"], -32601);
}

#[tokio::test]
async fn forwarded_tools_list_and_call_receive_results_and_errors() {
    let f = Fixture::new(None).await;
    f.initialize().await.assert_status(200);
    let call = f.start_call(17, "get_document");
    let request = f.receive().await;
    assert_eq!(request.method, "tools/call");
    assert_eq!(request.session_id, f.session_id);
    assert_eq!(
        request.params,
        json!({"name":"get_document","arguments":{}})
    );
    f.manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!({"content":[{"type":"text","text":"ok"}]}),
            },
        )
        .unwrap();
    let reply = call.await.unwrap();
    reply.assert_status(200);
    assert_eq!(reply.json()["id"], 17);
    assert_eq!(reply.json()["result"]["content"][0]["text"], "ok");
    let raw = f.raw(
        "POST",
        &format!("Mcp-Session-Id: {}\r\n", f.session_id),
        r#"{"jsonrpc":"2.0","id":"list","method":"tools/list"}"#,
    );
    let call = tokio::spawn(send(f.host.clone(), raw));
    let request = f.receive().await;
    assert_eq!(request.method, "tools/list");
    f.manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!({"tools":[]}),
            },
        )
        .unwrap();
    assert_eq!(call.await.unwrap().json()["result"], json!({"tools":[]}));
    let call = f.start_call(18, "get_document");
    let request = f.receive().await;
    f.manager
        .respond(
            &f.session_id,
            &request.request_id,
            serde_json::from_value(
                json!({"error":{"code":-32602,"message":"bad arguments","data":{"field":"x"}}}),
            )
            .unwrap(),
        )
        .unwrap();
    assert_eq!(
        call.await.unwrap().json()["error"],
        json!({"code":-32602,"message":"bad arguments","data":{"field":"x"}})
    );
    assert!(f
        .manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result { result: json!({}) }
        )
        .is_err());
}

#[tokio::test]
async fn deadlines_busy_fifth_call_cancellation_and_close_mid_call() {
    let f = Fixture::new(Some(Duration::from_millis(100))).await;
    f.initialize().await;
    let call = f.start_call(1, "render");
    let request = f.receive().await;
    let reply = call.await.unwrap();
    assert_eq!(
        reply.json()["result"],
        json!({"isError":true,"content":[{"type":"text","text":"ChemDraft tool deadline exceeded"}]})
    );
    assert!(f
        .manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result { result: json!({}) }
        )
        .is_err());
    let f = Fixture::new(None).await;
    f.initialize().await;
    let mut calls = Vec::new();
    for id in 1..=4 {
        calls.push(f.start_call(id, "render"));
        f.receive().await;
    }
    let reply = f.start_call(5, "render").await.unwrap();
    assert_eq!(
        reply.json()["error"],
        json!({"code":-32000,"message":"busy"})
    );
    f.call(json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}))
        .await
        .assert_status(202);
    let cancelled = f.receive().await;
    assert_eq!(cancelled.method, "cancel");
    assert_eq!(cancelled.request_id, "1");
    assert_eq!(
        calls.remove(0).await.unwrap().json()["error"]["message"],
        "ChemDraft request canceled"
    );
    f.manager.close(&f.session_id);
    for call in calls {
        let reply = call.await.unwrap();
        reply.assert_status(200);
        assert_eq!(reply.json()["error"]["message"], "ChemDraft session closed");
    }
    assert_listener_closed(&f.host).await;
}

#[test]
fn tool_timeout_is_a_model_visible_result() {
    assert_eq!(
        protocol::deadline_response(json!("extra-call"), "tools/call"),
        json!({"jsonrpc":"2.0","id":"extra-call","result":{
            "isError":true,"content":[{"type":"text","text":"ChemDraft tool deadline exceeded"}]
        }})
    );
    assert_eq!(
        protocol::deadline_response(json!("list"), "tools/list"),
        protocol::error(json!("list"), -32000, "ChemDraft did not answer in time")
    );
}

#[test]
fn tool_deadlines_preserve_reads_and_allow_bounded_confirmation() {
    let classes = [
        ("readCompute", 120),
        ("requestWrite", 480),
        ("render", 60),
        ("naming", 45),
    ];
    for (class, seconds) in classes {
        let catalog: protocol::SessionCatalog = serde_json::from_value(json!({"legacy":false,
            "tools":[{"name":"unfamiliar","deadline":class}]}))
        .unwrap();
        assert!(catalog.validate().is_ok());
        assert_eq!(
            catalog.deadline("tools/list", &json!({})),
            Some(Duration::from_secs(10))
        );
        assert_eq!(
            catalog.deadline("tools/call", &json!({"name":"unfamiliar"})),
            Some(Duration::from_secs(seconds))
        );
        assert_eq!(
            catalog.deadline("tools/call", &json!({"name":"render"})),
            None
        );
    }
    for entries in [
        json!([{"name":"ok","deadline":480000}]),
        json!([{"name":"ok","deadline":"forever"}]),
        json!([{"name":"ok","deadline":"readCompute","milliseconds":100}]),
    ] {
        assert!(serde_json::from_value::<protocol::SessionCatalog>(
            json!({"legacy":false,"tools":entries})
        )
        .is_err());
    }
    for names in [vec!["x", "x"], vec!["X"]] {
        let catalog: protocol::SessionCatalog = serde_json::from_value(json!({"legacy":false,
            "tools":names.iter().map(|name| json!({"name":name,"deadline":"readCompute"})).collect::<Vec<_>>()})).unwrap();
        assert!(catalog.validate().is_err());
    }
    for size in [48, 49] {
        let catalog: protocol::SessionCatalog = serde_json::from_value(json!({"legacy":true,
            "tools":(0..size).map(|i| json!({"name":format!("tool_{i}"),"deadline":"readCompute"})).collect::<Vec<_>>() })).unwrap();
        assert_eq!(catalog.validate().is_ok(), size == 48);
    }
    for (legacy, class, seconds, valid) in [
        (true, "readCompute", 1, true),
        (true, "requestWrite", 600, true),
        (true, "requestWrite", 601, false),
        (true, "requestWrite", 0, false),
        (true, "naming", 600, false),
        (false, "requestWrite", 600, false),
    ] {
        let catalog: protocol::SessionCatalog = serde_json::from_value(json!({"legacy":legacy,
            "tools":[{"name":"shared","deadline":class,"timeoutSeconds":seconds}]}))
        .unwrap();
        assert_eq!(catalog.validate().is_ok(), valid);
        if valid {
            assert_eq!(
                catalog.deadline("tools/call", &json!({"name":"shared"})),
                Some(Duration::from_secs(seconds + 15))
            );
        }
    }
}

#[test]
fn legacy_catalog_deadlines_match_the_desktop_adapter() {
    let catalog: protocol::SessionCatalog = serde_json::from_str(include_str!(
        "../../../src/assistant/legacyMcpCatalog.fixture.json"
    ))
    .unwrap();
    catalog.validate().unwrap();
    for (name, seconds) in [
        ("render", 60),
        ("name_to_structure", 45),
        ("structure_to_name", 45),
        ("get_document", 120),
        ("get_selection", 120),
        ("get_structure", 120),
        ("validate_smiles", 120),
        ("insert_structures", 480),
        ("insert_reaction", 480),
        ("insert_text", 480),
        ("insert_table", 480),
        ("edit_structure", 480),
        ("delete_objects", 480),
        ("style_objects", 480),
        ("move_objects", 480),
        ("extra_7", 120),
    ] {
        assert_eq!(
            catalog.deadline("tools/call", &json!({"name":name})),
            Some(Duration::from_secs(seconds))
        );
    }
    assert_eq!(
        catalog.unknown_tool(json!(1), &json!({"name":"missing"}))["result"]["content"][0]["text"],
        "Unknown assistant tool \"missing\"."
    );
}

#[tokio::test]
async fn catalog_membership_and_disconnect_over_http() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (sender, receiver) = mpsc::channel();
    let (manager, session) = super::session::memory_session(Arc::new(sender), session_catalog());
    let call = |name: &str| {
        let (mut client, stream) = tokio::io::duplex(8192);
        let manager = Arc::downgrade(&manager);
        tokio::spawn(async move {
            let service = hyper::service::service_fn(move |req| {
                let manager = manager.clone();
                async move {
                    let reply = super::server::handle(req, 1234, manager).await;
                    Ok::<_, std::convert::Infallible>(reply)
                }
            });
            let _ = hyper::server::conn::http1::Builder::new()
                .keep_alive(false)
                .serve_connection(hyper_util::rt::TokioIo::new(stream), service)
                .await;
        });
        let body = json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name}})
            .to_string();
        let raw = format!("POST /mcp/session HTTP/1.1\r\nHost: 127.0.0.1:1234\r\nAuthorization: Bearer rust-only\r\nMcp-Session-Id: session\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        async move {
            client.write_all(raw.as_bytes()).await.unwrap();
            client
        }
    };
    let mut omitted = call("missing").await;
    let mut reply = String::new();
    omitted.read_to_string(&mut reply).await.unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(reply.split_once("\r\n\r\n").unwrap().1).unwrap()["error"]
            ["code"],
        -32602
    );
    assert!(receiver.try_recv().is_err());

    let client = call("get_document").await;
    let receive = |receiver: mpsc::Receiver<McpBridgeRequest>| {
        tokio::task::spawn_blocking(move || {
            let message = receiver.recv_timeout(Duration::from_secs(3)).unwrap();
            (receiver, message)
        })
    };
    let (receiver, request) = receive(receiver).await.unwrap();
    assert_eq!(request.method, "tools/call");
    drop(client);
    let (_, cancelled) = receive(receiver).await.unwrap();
    assert_eq!(cancelled.method, "cancel");
    assert_eq!(cancelled.request_id, request.request_id);
    assert!(session.pending.lock().unwrap().is_empty());
}

#[tokio::test]
async fn write_call_survives_120_seconds_waiting_for_the_bridge() {
    // Exercise real HTTP, production deadlines and pending-call cancellation, without the
    // fixture's short timeout override. Tokio test-util is not enabled in the desktop crate.
    let f = Fixture::new(None).await;
    f.initialize().await.assert_status(200);
    let start = |id, name| {
        let raw = f.raw("POST", &format!("Mcp-Session-Id: {}\r\n", f.session_id),
            &json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":name,"arguments":{}}}).to_string());
        tokio::spawn(send_with_read_timeout(
            f.host.clone(),
            raw,
            Duration::from_secs(135),
        ))
    };
    let write = start(1, "insert_structures");
    let request = f.receive().await;
    assert_eq!(request.params["name"], "insert_structures");
    let read = start(2, "get_document");
    let read_request = f.receive().await;
    tokio::time::sleep(Duration::from_secs(121)).await;
    assert!(
        !write.is_finished(),
        "write timed out before the human decision cap"
    );
    assert_eq!(read.await.unwrap().json()["result"]["isError"], true);
    let cancelled = f.receive().await;
    assert_eq!(cancelled.method, "cancel");
    assert_eq!(cancelled.request_id, read_request.request_id);
    assert!(
        f.receiver.lock().unwrap().try_recv().is_err(),
        "write must not be cancelled"
    );
    f.manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!({"content":[{"type":"text","text":"inserted after confirmation"}]}),
            },
        )
        .unwrap();
    let reply = write.await.unwrap();
    reply.assert_status(200);
    assert_eq!(reply.json()["id"], 1);
    assert_eq!(
        reply.json()["result"]["content"][0]["text"],
        "inserted after confirmation"
    );
}

#[tokio::test]
async fn result_limit_and_dead_webview_breaks_session() {
    let f = Fixture::new(None).await;
    f.initialize().await;
    let call = f.start_call(1, "render");
    let request = f.receive().await;
    assert!(f
        .manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!("x".repeat(protocol::RESULT_LIMIT))
            }
        )
        .is_err());
    f.manager
        .respond(
            &f.session_id,
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!("x".repeat(protocol::RESULT_LIMIT - 3)),
            },
        )
        .unwrap();
    assert_eq!(
        call.await.unwrap().json()["error"]["message"],
        "MCP result exceeds 8 MiB"
    );
    struct Gone;
    impl BridgeSink for Gone {
        fn send(&self, _: McpBridgeRequest) -> Result<(), String> {
            Err("webview gone".into())
        }
    }
    let opened = f
        .manager
        .open_catalog(
            "org.test".into(),
            "Gone".into(),
            session_catalog(),
            Arc::new(Gone),
        )
        .unwrap();
    let (url, token) = f.manager.credentials(&opened.session_id).unwrap();
    let path = url.strip_prefix(&format!("http://{}", f.host)).unwrap();
    let raw = f
        .raw(
            "POST",
            &format!("Mcp-Session-Id: {}\r\n", opened.session_id),
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        )
        .replace(&f.path, path)
        .replace(&f.token, &token);
    let reply = f.send(raw).await;
    assert_eq!(reply.json()["error"]["message"], "ChemDraft session closed");
    assert!(f.manager.credentials(&opened.session_id).is_none());
}

#[tokio::test]
async fn lazy_listener_session_limits_randomness_close_and_shutdown() {
    let manager = Arc::new(SessionManager::default());
    assert!(!manager.status().listening);
    let (sender, _) = mpsc::channel();
    for (plugin, name) in [
        ("../invalid", "Test"),
        ("good", ""),
        ("good", &"x".repeat(257)),
    ] {
        assert!(manager
            .open_catalog(
                plugin.into(),
                name.into(),
                session_catalog(),
                Arc::new(sender.clone())
            )
            .is_err());
    }
    let mut ids = Vec::new();
    for plugin in 0..4 {
        for _ in 0..2 {
            ids.push(
                manager
                    .open_catalog(
                        format!("plugin.{plugin}"),
                        "Test".into(),
                        session_catalog(),
                        Arc::new(sender.clone()),
                    )
                    .unwrap()
                    .session_id,
            );
        }
        assert!(manager
            .open_catalog(
                format!("plugin.{plugin}"),
                "Test".into(),
                session_catalog(),
                Arc::new(sender.clone())
            )
            .is_err());
    }
    assert!(manager
        .open_catalog(
            "plugin.other".into(),
            "Test".into(),
            session_catalog(),
            Arc::new(sender)
        )
        .is_err());
    let credentials = ids
        .iter()
        .map(|id| manager.credentials(id).unwrap())
        .collect::<Vec<_>>();
    for i in 0..ids.len() {
        for j in i + 1..ids.len() {
            assert_ne!(ids[i], ids[j]);
            assert_ne!(credentials[i].1, credentials[j].1);
        }
    }
    let host = credentials[0]
        .0
        .strip_prefix("http://")
        .unwrap()
        .split('/')
        .next()
        .unwrap()
        .to_owned();
    manager.close(&ids[0]);
    assert_eq!(manager.status().session_count, 7);
    let raw = format!("POST /mcp/{} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}", ids[0], host);
    send(host.clone(), raw).await.assert_status(404);
    manager.shutdown();
    assert!(!manager.status().listening);
    assert_eq!(manager.status().session_count, 0);
    assert_listener_closed(&host).await;
    let (sender, _) = mpsc::channel();
    assert!(manager
        .open_catalog(
            "plugin.new".into(),
            "Test".into(),
            session_catalog(),
            Arc::new(sender)
        )
        .is_err());
}

#[tokio::test]
async fn sixteen_connections_and_header_timeout() {
    let f = Fixture::new(None).await;
    let mut sockets = Vec::new();
    for _ in 0..16 {
        sockets.push(tokio::net::TcpStream::connect(&f.host).await.unwrap());
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    use tokio::io::AsyncReadExt;
    let mut extra = tokio::net::TcpStream::connect(&f.host).await.unwrap();
    let mut byte = [0];
    let refused = tokio::time::timeout(Duration::from_secs(1), extra.read(&mut byte))
        .await
        .unwrap();
    assert!(
        matches!(refused, Ok(0))
            || refused.is_err_and(|e| e.kind() == std::io::ErrorKind::ConnectionReset)
    );
    // No response, and no lingering socket, after the production ten-second header deadline.
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(11), sockets[0].read(&mut byte))
            .await
            .unwrap()
            .unwrap(),
        0
    );
    drop(sockets);
    f.initialize().await.assert_status(200);
}

#[test]
fn commands_have_generated_permissions_and_main_only_capability() {
    let capability: Value =
        serde_json::from_str(include_str!("../../capabilities/assistant-mcp.json")).unwrap();
    assert_eq!(capability["windows"], json!(["main"]));
    assert!(capability.get("webviews").is_none());
    let source = include_str!("../lib.rs");
    let handler = source
        .split_once("generate_handler![")
        .unwrap()
        .1
        .split(']')
        .next()
        .unwrap();
    let build = include_str!("../../build.rs");
    for command in [
        "assistant_mcp_session_open",
        "assistant_mcp_session_close",
        "assistant_mcp_respond",
        "assistant_mcp_status",
    ] {
        assert!(handler.contains(&format!("assistant_mcp::{command},")));
        assert!(build.contains(&format!("\"{command}\"")));
        let permission = format!("allow-{}", command.replace('_', "-"));
        assert!(capability["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!(permission)));
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("permissions/autogenerated")
            .join(format!("{command}.toml"));
        assert!(std::fs::read_to_string(path)
            .unwrap()
            .contains(&format!("commands.allow = [\"{command}\"]")));
    }
    assert!(!handler.contains("session_credentials"));
}

#[tokio::test]
async fn idle_body_is_bounded_and_responses_close_connections() {
    assert_eq!(super::server::HEADER_TIMEOUT, Duration::from_secs(10));
    assert_eq!(super::server::IDLE_TIMEOUT, Duration::from_secs(60));
    // Exercise the same timer over a socket, without making CI wait a minute.
    let f = Fixture::new(Some(Duration::from_millis(200))).await;
    let mut socket = tokio::net::TcpStream::connect(&f.host).await.unwrap();
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let raw = f
        .raw("POST", "", "{")
        .replace("Content-Length: 1", "Content-Length: 100");
    socket.write_all(raw.as_bytes()).await.unwrap();
    let mut bytes = Vec::new();
    tokio::time::timeout(Duration::from_secs(2), socket.read_to_end(&mut bytes))
        .await
        .unwrap()
        .unwrap();
    let response = String::from_utf8(bytes).unwrap().to_ascii_lowercase();
    assert!(response.starts_with("http/1.1 400"));
    assert!(response.contains("connection: close"));
    assert!(!response.contains("access-control-"));
}

/// Serves one JSON-RPC request through the real handler, without a socket, and returns the client
/// end with the request written.
async fn serve_memory(manager: &Arc<SessionManager>, body: Value) -> tokio::io::DuplexStream {
    serve_memory_to(manager, "session", body).await
}

/// `serve_memory` for the memory session `session_id`.
async fn serve_memory_to(
    manager: &Arc<SessionManager>,
    session_id: &str,
    body: Value,
) -> tokio::io::DuplexStream {
    use tokio::io::AsyncWriteExt;
    let (mut client, stream) = tokio::io::duplex(8192);
    let manager = Arc::downgrade(manager);
    tokio::spawn(async move {
        let service = hyper::service::service_fn(move |req| {
            let manager = manager.clone();
            async move {
                let reply = super::server::handle(req, 1234, manager).await;
                Ok::<_, std::convert::Infallible>(reply)
            }
        });
        let _ = hyper::server::conn::http1::Builder::new()
            .keep_alive(false)
            .serve_connection(hyper_util::rt::TokioIo::new(stream), service)
            .await;
    });
    let body = body.to_string();
    let raw = format!("POST /mcp/{session_id} HTTP/1.1\r\nHost: 127.0.0.1:1234\r\nAuthorization: Bearer rust-only\r\nMcp-Session-Id: {session_id}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    client.write_all(raw.as_bytes()).await.unwrap();
    client
}

fn tool_call(id: u64, name: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":name,"arguments":{}}})
}

async fn next_request(
    receiver: mpsc::Receiver<McpBridgeRequest>,
) -> (mpsc::Receiver<McpBridgeRequest>, McpBridgeRequest) {
    tokio::task::spawn_blocking(move || {
        let message = receiver.recv_timeout(Duration::from_secs(3)).unwrap();
        (receiver, message)
    })
    .await
    .unwrap()
}

async fn assert_ends(life: ToolCallLife) {
    tokio::time::timeout(Duration::from_secs(3), life.ended())
        .await
        .expect("the recorded tool call's lifetime did not end");
}

/// An assistant session's catalog: a host tool, and `build_framework`, shared by `plugin.b`.
fn shared_catalog() -> protocol::SessionCatalog {
    serde_json::from_value(json!({"legacy":true,"tools":[
        {"name":"render","deadline":"render"},
        {"name":"build_framework","deadline":"requestWrite","sharedBy":"plugin.b"}
    ]}))
    .unwrap()
}

/// Confirms `plugin.b` as the sole sharer of `build_framework`, installed as revision 1.
fn resolver() -> Arc<SharedToolResolver> {
    Arc::new(|requester, owner, tool| {
        (requester != owner && owner == "plugin.b" && tool == "build_framework")
            .then(|| Box::new(1_u32) as Revision)
    })
}

fn claim<'a>(
    session_id: &'a str,
    mcp_request_id: &'a str,
    assistant_request_id: &'a str,
    owner: &'a str,
) -> ToolCallClaim<'a> {
    ToolCallClaim {
        session_id,
        mcp_request_id,
        assistant_request_id,
        owner,
        tool: "build_framework",
    }
}

fn revision(expected: u32) -> impl FnOnce(&(dyn Any + Send + Sync)) -> bool {
    move |recorded| recorded.downcast_ref::<u32>() == Some(&expected)
}

/// Claims each shared tool call for `plugin.b` as the host is told about it, so a claim can only
/// succeed if the session recorded the call first, and records whether a claimed call was still
/// live when the host was told to cancel it.
struct ClaimOnDelivery {
    manager: std::sync::OnceLock<std::sync::Weak<SessionManager>>,
    claims: std::sync::Mutex<Vec<Result<ToolCallLife, ClaimError>>>,
    live_at_cancel: std::sync::Mutex<Vec<bool>>,
    sender: std::sync::Mutex<mpsc::Sender<McpBridgeRequest>>,
}

impl ClaimOnDelivery {
    fn new(sender: mpsc::Sender<McpBridgeRequest>) -> Arc<Self> {
        Arc::new(Self {
            manager: Default::default(),
            claims: Default::default(),
            live_at_cancel: Default::default(),
            sender: std::sync::Mutex::new(sender),
        })
    }

    fn last_claim(&self) -> ToolCallLife {
        self.claims
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .as_ref()
            .unwrap()
            .clone()
    }
}

impl BridgeSink for ClaimOnDelivery {
    fn send(&self, request: McpBridgeRequest) -> Result<(), String> {
        if request.method == "tools/call" && request.params["name"] == "build_framework" {
            let manager = self
                .manager
                .get()
                .and_then(std::sync::Weak::upgrade)
                .unwrap();
            self.claims.lock().unwrap().push(manager.claim_tool_call(
                &claim(
                    &request.session_id,
                    &request.request_id,
                    "request-one",
                    "plugin.b",
                ),
                revision(1),
            ));
        }
        if request.method == "cancel" {
            if let Some(Ok(life)) = self.claims.lock().unwrap().last() {
                self.live_at_cancel.lock().unwrap().push(life.is_live());
            }
        }
        self.sender
            .lock()
            .unwrap()
            .send(request)
            .map_err(|e| e.to_string())
    }
}

fn claiming_session() -> (
    Arc<SessionManager>,
    Arc<super::session::Session>,
    Arc<ClaimOnDelivery>,
    mpsc::Receiver<McpBridgeRequest>,
) {
    let (sender, receiver) = mpsc::channel();
    let sink = ClaimOnDelivery::new(sender);
    let (manager, session) = super::session::memory_session(sink.clone(), shared_catalog());
    manager.set_shared_tool_resolver(resolver());
    sink.manager.set(Arc::downgrade(&manager)).unwrap();
    (manager, session, sink, receiver)
}

#[tokio::test]
async fn a_tool_call_is_recorded_before_delivery_and_backs_one_handoff_until_answered() {
    let (manager, session, sink, receiver) = claiming_session();
    let _client = serve_memory(&manager, tool_call(7, "build_framework")).await;
    let (_receiver, request) = next_request(receiver).await;
    assert_eq!(request.method, "tools/call");
    let life = sink.last_claim();
    assert!(life.is_live());
    let id = request.request_id.as_str();

    // Only the recorded call: by its own id, tool, session and assistant request, for the owner
    // and revision it was dispatched to, in a session of another plugin, once.
    let refused = |claim: ToolCallClaim, expected: u32| {
        manager.claim_tool_call(&claim, revision(expected)).err()
    };
    assert_eq!(
        refused(claim("session", id, "request-one", "plugin.b"), 1),
        Some(ClaimError::AlreadyClaimed)
    );
    assert_eq!(
        refused(
            ToolCallClaim {
                tool: "render",
                ..claim("session", id, "request-one", "plugin.b")
            },
            1
        ),
        Some(ClaimError::NoRecordedCall)
    );
    assert_eq!(
        refused(claim("session", "999", "request-one", "plugin.b"), 1),
        Some(ClaimError::NoRecordedCall)
    );
    assert_eq!(
        refused(claim("session", id, "request-one", "plugin.a"), 1),
        Some(ClaimError::SamePlugin)
    );
    assert_eq!(
        refused(claim("session", id, "request-one", "plugin.c"), 1),
        Some(ClaimError::OtherOwner)
    );
    assert_eq!(
        refused(claim("session", id, "request-two", "plugin.b"), 1),
        Some(ClaimError::OtherRequest)
    );
    assert_eq!(
        refused(claim("missing", id, "request-one", "plugin.b"), 1),
        Some(ClaimError::UnknownSession)
    );

    manager
        .respond(
            "session",
            id,
            McpBridgeResponse::Result {
                result: json!({"content":[]}),
            },
        )
        .unwrap();
    assert!(!life.is_live());
    assert_ends(life).await;
    assert!(session.pending.lock().unwrap().is_empty());
    assert_eq!(
        refused(claim("session", id, "request-one", "plugin.b"), 1),
        Some(ClaimError::NoRecordedCall)
    );
}

#[tokio::test]
async fn a_call_dispatched_under_another_revision_backs_no_handoff() {
    let (sender, receiver) = mpsc::channel();
    let (manager, _session) = super::session::memory_session(Arc::new(sender), shared_catalog());
    manager.set_shared_tool_resolver(resolver());
    let _client = serve_memory(&manager, tool_call(7, "build_framework")).await;
    let (_receiver, request) = next_request(receiver).await;
    let attempt = |expected| {
        manager
            .claim_tool_call(
                &claim("session", &request.request_id, "request-one", "plugin.b"),
                revision(expected),
            )
            .err()
    };
    // The owner was installed as revision 1 when the call was dispatched.
    assert_eq!(attempt(2), Some(ClaimError::OtherRevision));
    // The refusal did not spend the call.
    assert_eq!(attempt(1), None);
}

#[tokio::test]
async fn a_recorded_call_ends_with_a_cancellation_a_disconnect_or_the_session() {
    let (manager, _session, sink, receiver) = claiming_session();
    let live_at_cancel = || sink.live_at_cancel.lock().unwrap().pop();

    // A tools/list request is never a tool call.
    let _list = serve_memory(
        &manager,
        json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}),
    )
    .await;
    let (receiver, listed) = next_request(receiver).await;
    assert_eq!(listed.method, "tools/list");
    assert_eq!(
        manager
            .claim_tool_call(
                &claim("session", &listed.request_id, "request-one", "plugin.b"),
                revision(1)
            )
            .err(),
        Some(ClaimError::NoRecordedCall)
    );

    // The caller's cancellation notification: the call's lifetime ends before the host is told.
    let _cancelled = serve_memory(&manager, tool_call(2, "build_framework")).await;
    let (receiver, _) = next_request(receiver).await;
    let life = sink.last_claim();
    let _notice = serve_memory(
        &manager,
        json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":2}}),
    )
    .await;
    let (receiver, cancel) = next_request(receiver).await;
    assert_eq!(cancel.method, "cancel");
    assert_eq!(live_at_cancel(), Some(false));
    assert_ends(life).await;

    // The caller disconnecting.
    let client = serve_memory(&manager, tool_call(3, "build_framework")).await;
    let (receiver, _) = next_request(receiver).await;
    let life = sink.last_claim();
    drop(client);
    let (receiver, cancel) = next_request(receiver).await;
    assert_eq!(cancel.method, "cancel");
    assert_eq!(live_at_cancel(), Some(false));
    assert_ends(life).await;

    // The session closing.
    let _closed = serve_memory(&manager, tool_call(4, "build_framework")).await;
    let (receiver, request) = next_request(receiver).await;
    let life = sink.last_claim();
    manager.close("session");
    let (_receiver, cancel) = next_request(receiver).await;
    assert_eq!(cancel.method, "cancel");
    assert_eq!(live_at_cancel(), Some(false));
    assert!(!life.is_live());
    assert_eq!(
        manager
            .claim_tool_call(
                &claim("session", &request.request_id, "request-one", "plugin.b"),
                revision(1)
            )
            .err(),
        Some(ClaimError::UnknownSession)
    );
}

#[tokio::test]
async fn answering_a_claimed_call_never_waits_and_ends_its_lifetime_before_the_reply() {
    let (sender, receiver) = mpsc::channel();
    let (manager, _session) = super::session::memory_session(Arc::new(sender), shared_catalog());
    manager.set_shared_tool_resolver(resolver());
    let mut client = serve_memory(&manager, tool_call(5, "build_framework")).await;
    let (_receiver, request) = next_request(receiver).await;
    let life = manager
        .claim_tool_call(
            &claim("session", &request.request_id, "request-one", "plugin.b"),
            revision(1),
        )
        .unwrap();
    assert!(life.is_live());
    // Answered on this thread, as the host's reply is: it returns at once, with the call ended.
    manager
        .respond(
            "session",
            &request.request_id,
            McpBridgeResponse::Result {
                result: json!({"content":[]}),
            },
        )
        .unwrap();
    assert!(!life.is_live());
    let mut reply = Vec::new();
    use tokio::io::AsyncReadExt;
    client.read_to_end(&mut reply).await.unwrap();
    assert!(String::from_utf8_lossy(&reply).contains("\"result\":{\"content\":[]}"));
    assert_ends(life).await;
}

#[tokio::test]
async fn an_answered_cancelled_or_abandoned_call_cannot_be_claimed() {
    let (sender, receiver) = mpsc::channel();
    let (manager, _session) = super::session::memory_session(Arc::new(sender), shared_catalog());
    manager.set_shared_tool_resolver(resolver());
    let attempt = |request_id: &str| {
        manager
            .claim_tool_call(
                &claim("session", request_id, "request-one", "plugin.b"),
                revision(1),
            )
            .err()
    };

    // Answered before any claim.
    let _answered = serve_memory(&manager, tool_call(1, "build_framework")).await;
    let (receiver, answered) = next_request(receiver).await;
    manager
        .respond(
            "session",
            &answered.request_id,
            McpBridgeResponse::Result {
                result: json!({"content":[]}),
            },
        )
        .unwrap();
    assert_eq!(
        attempt(&answered.request_id),
        Some(ClaimError::NoRecordedCall)
    );

    // Cancelled by the caller before any claim.
    let _cancelled = serve_memory(&manager, tool_call(2, "build_framework")).await;
    let (receiver, cancelled) = next_request(receiver).await;
    let _notice = serve_memory(
        &manager,
        json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":2}}),
    )
    .await;
    let (receiver, cancel) = next_request(receiver).await;
    assert_eq!(cancel.method, "cancel");
    assert_eq!(
        attempt(&cancelled.request_id),
        Some(ClaimError::NoRecordedCall)
    );

    // Abandoned by a caller that disconnected before any claim.
    let client = serve_memory(&manager, tool_call(3, "build_framework")).await;
    let (receiver, abandoned) = next_request(receiver).await;
    drop(client);
    let (_receiver, cancel) = next_request(receiver).await;
    assert_eq!(cancel.method, "cancel");
    assert_eq!(
        attempt(&abandoned.request_id),
        Some(ClaimError::NoRecordedCall)
    );
}

#[tokio::test]
async fn two_live_sessions_each_back_only_their_own_request_and_owner() {
    let manager = Arc::new(SessionManager::default());
    manager.set_shared_tool_resolver(resolver());
    let (to_first, from_first) = mpsc::channel();
    let (to_second, from_second) = mpsc::channel();
    // Two live sessions of the same assistant plugin, for two assistant requests. The second
    // offers a tool of its own under the shared tool's name.
    let own_tool: protocol::SessionCatalog = serde_json::from_value(json!({"legacy":true,"tools":[
        {"name":"build_framework","deadline":"readCompute"}
    ]}))
    .unwrap();
    super::session::memory_session_in(
        &manager,
        "first",
        "plugin.a",
        Some("request-one"),
        Arc::new(to_first),
        shared_catalog(),
    );
    super::session::memory_session_in(
        &manager,
        "second",
        "plugin.a",
        Some("request-two"),
        Arc::new(to_second),
        own_tool,
    );
    let _first = serve_memory_to(&manager, "first", tool_call(1, "build_framework")).await;
    let (_from_first, first) = next_request(from_first).await;
    let _second = serve_memory_to(&manager, "second", tool_call(1, "build_framework")).await;
    let (_from_second, second) = next_request(from_second).await;
    // Each session numbers its own calls: both live calls carry the same request id.
    assert_eq!(first.request_id, second.request_id);
    let id = first.request_id.as_str();
    let attempt = |session, request, owner| {
        manager
            .claim_tool_call(&claim(session, id, request, owner), revision(1))
            .err()
    };

    // A session other than the one carrying the call of the arm's assistant request.
    assert_eq!(
        attempt("second", "request-one", "plugin.b"),
        Some(ClaimError::OtherRequest)
    );
    assert_eq!(
        attempt("first", "request-two", "plugin.b"),
        Some(ClaimError::OtherRequest)
    );
    // The requester's own tool under the shared tool's name is no call of the owner's tool.
    assert_eq!(
        attempt("second", "request-two", "plugin.b"),
        Some(ClaimError::NoRecordedCall)
    );
    // A same-named shared tool of another owner.
    assert_eq!(
        attempt("first", "request-one", "plugin.c"),
        Some(ClaimError::OtherOwner)
    );
    // The dispatch's own session, request and owner.
    assert!(attempt("first", "request-one", "plugin.b").is_none());
}

#[tokio::test]
async fn a_call_forwarded_without_a_confirmed_owner_is_never_claimable() {
    // No resolver: the session cannot confirm the owner, so it records no dispatch.
    let (sender, receiver) = mpsc::channel();
    let (manager, _session) = super::session::memory_session(Arc::new(sender), shared_catalog());
    let _client = serve_memory(&manager, tool_call(1, "build_framework")).await;
    let (_receiver, request) = next_request(receiver).await;
    assert_eq!(
        manager
            .claim_tool_call(
                &claim("session", &request.request_id, "request-one", "plugin.b"),
                revision(1)
            )
            .err(),
        Some(ClaimError::NoRecordedCall)
    );
}

#[test]
fn a_catalog_names_shared_owners_only_for_assistant_sessions_and_never_the_requester() {
    let parse = |legacy: bool, owner: &str| {
        serde_json::from_value::<protocol::SessionCatalog>(json!({"legacy":legacy,"tools":[
            {"name":"build_framework","deadline":"requestWrite","sharedBy":owner}
        ]}))
        .unwrap()
    };
    assert!(parse(true, "plugin.b").validate().is_ok());
    assert_eq!(
        parse(true, "plugin.b").shared_owner("build_framework"),
        Some("plugin.b")
    );
    assert!(parse(false, "plugin.b").validate().is_err());
    assert!(parse(true, "../plugin").validate().is_err());
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        let manager = Arc::new(SessionManager::default());
        let (sender, _receiver) = mpsc::channel();
        assert!(manager
            .open_session(
                "plugin.b".into(),
                "Plugin".into(),
                parse(true, "plugin.b"),
                Arc::new(sender.clone()),
                Some("request-one".into()),
            )
            .is_err());
        assert!(manager
            .open_session(
                "plugin.a".into(),
                "Plugin".into(),
                parse(true, "plugin.b"),
                Arc::new(sender),
                Some("\u{7}".into()),
            )
            .is_err());
        manager.shutdown();
    });
}
