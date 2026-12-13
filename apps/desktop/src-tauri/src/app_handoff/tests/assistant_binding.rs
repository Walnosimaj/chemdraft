//! An assistant handoff must match a tool call recorded by the native MCP session; remembered
//! decisions then apply to it as they do to a menu click.
use super::super::consent::Decision;
use super::*;
use crate::{
    app_handoff::{
        arming::{AssistantArm, MenuInvocation},
        dialogs::{NativeAnswer, NativePrompt},
        endpoint::{arm_assistant_call, authorize_call, resolve_consent},
    },
    assistant_mcp::session::{RecordedCalls, ToolCallLife},
};

const TOOL: &str = "build_framework";
const INVOCATION: &str = "build_framework-invocation-one";
const REQUESTER: &str = "org.chemdraft.assistant";

fn install(dir: &Path) {
    let package = dir.join("installed-plugins").join(PLUGIN);
    fs::create_dir_all(&package).unwrap();
    fs::write(
        package.join("manifest.json"),
        json!({
            "id": PLUGIN, "version": "1.0.0", "name": "Test",
            "permissions": ["apps.handoff", "native.execute", "assistant.tools.share"],
            "contributes": {"assistantTools": [{"name": TOOL}],
                "commands": [{"id": COMMAND}], "menus": [{"commandId": COMMAND}]}
        })
        .to_string(),
    )
    .unwrap();
    fs::write(
        dir.join("installed-plugins.json"),
        json!({"version": 1, "plugins": [{
            "id": PLUGIN, "version": "1.0.0", "stagedPath": format!("installed-plugins/{PLUGIN}"),
            "sourceChecksum": "a".repeat(64), "installedAt": "today", "handoffInstallId": INSTALL_ID
        }]})
        .to_string(),
    )
    .unwrap();
}

struct Fixture {
    catalog: TestDir,
    endpoint: Endpoint,
    calls: RecordedCalls,
}

impl Fixture {
    fn new() -> Self {
        let catalog = TestDir::new();
        install(&catalog.0);
        let endpoint = Endpoint::default();
        endpoint
            .arms
            .retain_menu_commands([(COMMAND.into(), true)].into());
        Self {
            catalog,
            endpoint,
            calls: RecordedCalls::new(REQUESTER),
        }
    }

    /// The endpoint's arming, with `claim` standing in for the native session lookup.
    fn arm_with(
        &self,
        invocation_id: &str,
        quitting: bool,
        claim: impl FnOnce(&str) -> Result<ToolCallLife, String>,
    ) -> Result<MenuInvocation, String> {
        arm_assistant_call(
            &self.endpoint,
            &AssistantArm {
                plugin_id: PLUGIN,
                request_id: "request-one",
                invocation_id,
                timeout: Duration::from_secs(600),
            },
            Instant::now(),
            || quitting,
            |id| catalog::load(&self.catalog.0, id, true),
            claim,
        )
        .map(|(invocation, _)| invocation)
    }

    /// Arms for the recorded call `request_id`, as the endpoint does for the webview's ids.
    fn arm(&self, invocation_id: &str, request_id: &str) -> Result<MenuInvocation, String> {
        self.arm_with(invocation_id, false, |tool| {
            self.calls.claim(request_id, PLUGIN, tool)
        })
    }

    fn submit(&self, invocation: &MenuInvocation) -> Result<Submission, String> {
        let payload = json!({
            "invocation": invocation,
            "method": "sendFile",
            "request": {"appId": APP_ID, "fileName": "drawing", "extension": "xyz", "text": XYZ}
        });
        authorize_call(&self.endpoint.arms, payload, Instant::now())
            .map(|call| call.submission.expect("a send claims its click"))
    }
}

struct Consents {
    _dir: TestDir,
    store: Store,
    app_id: String,
}

impl Consents {
    fn remembering(decision: Option<Decision>) -> Self {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let app_id = store.pick(PLUGIN, stored_target(false), |_| None).unwrap();
        let consents = Self {
            _dir: dir,
            store,
            app_id,
        };
        if let Some(decision) = decision {
            consents
                .store
                .remember(
                    &consents.entry(),
                    &stored_target(false),
                    "digest".into(),
                    INSTALL_ID,
                    decision,
                )
                .unwrap();
        }
        consents
    }

    fn entry(&self) -> super::super::consent::Entry {
        self.store.get(PLUGIN, &self.app_id, None).unwrap().unwrap()
    }

    /// Resolves consent through the production review: `shown` records whether the native box
    /// would have opened, and `answer` is the user's click in it.
    async fn resolve(
        &self,
        proof: &Submission,
        shown: &Cell<bool>,
        answer: NativeAnswer,
    ) -> Result<Option<super::super::consent::Authorization>, String> {
        resolve_consent(
            &self.store,
            proof,
            self.entry(),
            &stored_target(false),
            "digest".into(),
            INSTALL_ID,
            |remembered| {
                dialogs::review(
                    remembered,
                    "Test",
                    &[],
                    async { Ok(Some(NativePrompt::send("Test App", "Test", &[]))) },
                    move |_| {
                        shown.set(true);
                        async move { Ok(answer) }
                    },
                )
            },
        )
        .await
    }
}

#[test]
fn an_assistant_handoff_with_no_recorded_tool_call_does_not_arm() {
    let f = Fixture::new();
    // Nothing recorded under this id.
    let refusal = f.arm(INVOCATION, "1").err().unwrap();
    assert!(refusal.contains("assistant's own tool call"), "{refusal}");

    // A recorded call of another tool.
    f.calls.record("2", "render");
    assert!(f.arm(INVOCATION, "2").is_err());

    // A session that is not the native one.
    assert!(f
        .arm_with(INVOCATION, false, |tool| {
            f.calls
                .manager
                .claim_tool_call("missing", "2", PLUGIN, tool)
                .map_err(|error| error.message().to_owned())
        })
        .is_err());

    // A call already answered.
    f.calls.record("3", TOOL);
    f.calls.end("3");
    assert!(f.arm(INVOCATION, "3").is_err());

    // A call in the handing-off plugin's own session.
    let own = RecordedCalls::new(PLUGIN);
    own.record("4", TOOL);
    assert!(f
        .arm_with(INVOCATION, false, |tool| own.claim("4", PLUGIN, tool))
        .is_err());

    // None of the refusals left an arm behind: the same invocation still arms for a recorded call.
    f.calls.record("5", TOOL);
    let invocation = f.arm(INVOCATION, "5").unwrap();
    assert!(f.submit(&invocation).is_ok());
}

#[test]
fn a_recorded_tool_call_backs_one_handoff_and_a_refused_arming_does_not_spend_it() {
    let f = Fixture::new();
    f.calls.record("7", TOOL);
    // Refused before the call is consulted, so the call stays available.
    assert_eq!(
        f.arm_with(INVOCATION, true, |_| panic!("claimed while quitting"))
            .err()
            .as_deref(),
        Some("ChemDraft is quitting.")
    );
    assert!(f.arm("render-invocation-one", "7").is_err());
    let first = f.arm(INVOCATION, "7").unwrap();
    let refusal = f.arm("build_framework-invocation-two", "7").err().unwrap();
    assert!(
        refusal.contains("already started an app handoff"),
        "{refusal}"
    );
    assert!(f.submit(&first).is_ok());
}

#[tokio::test]
async fn an_assistant_handoff_backed_by_a_recorded_call_keeps_a_remembered_approval() {
    let f = Fixture::new();
    let consents = Consents::remembering(Some(Decision::Allow));
    f.calls.record("8", TOOL);
    let proof = f.submit(&f.arm(INVOCATION, "8").unwrap()).unwrap();
    let shown = Cell::new(false);
    let grant = consents
        .resolve(&proof, &shown, NativeAnswer::default())
        .await
        .unwrap()
        .expect("the remembered approval allows the handoff");
    assert!(!shown.get(), "a remembered approval opened the native box");
    assert!(consents
        .store
        .with_authorization(&grant, |_| proof.launch(|| ()))
        .unwrap()
        .unwrap()
        .is_ok());
}

#[tokio::test]
async fn an_assistant_handoff_ends_with_its_tool_call() {
    let f = Fixture::new();
    let consents = Consents::remembering(Some(Decision::Allow));
    f.calls.record("9", TOOL);
    let invocation = f.arm(INVOCATION, "9").unwrap();
    let proof = f.submit(&invocation).unwrap();
    let grant = consents
        .resolve(&proof, &Cell::new(false), NativeAnswer::default())
        .await
        .unwrap()
        .unwrap();
    // The assistant's call is answered, cancelled or times out before the launch.
    f.calls.end("9");
    assert!(consents
        .store
        .with_authorization(&grant, |_| proof
            .launch(|| panic!("launched after its tool call ended")))
        .unwrap()
        .unwrap()
        .is_err());
    drop(proof);
    assert!(f.submit(&invocation).is_err());

    // Ended before submission: the click cannot be claimed at all.
    f.calls.record("10", TOOL);
    let invocation = f.arm("build_framework-invocation-two", "10").unwrap();
    f.calls.end("10");
    assert!(f.submit(&invocation).is_err());
}

#[tokio::test]
async fn an_assistant_handoff_without_a_remembered_decision_asks_in_the_native_box() {
    let f = Fixture::new();
    let consents = Consents::remembering(None);
    f.calls.record("11", TOOL);
    let proof = f.submit(&f.arm(INVOCATION, "11").unwrap()).unwrap();
    let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
    let shown = Cell::new(false);
    let grant = consents
        .resolve(
            &proof,
            &shown,
            NativeAnswer {
                allowed: true,
                remember: false,
            },
        )
        .await
        .unwrap();
    assert!(shown.get());
    assert!(grant.is_some());
}

#[tokio::test]
async fn a_menu_click_with_a_remembered_approval_still_skips_the_box() {
    let f = Fixture::new();
    let consents = Consents::remembering(Some(Decision::Allow));
    let proof = f
        .endpoint
        .arms
        .arm(PLUGIN, COMMAND, Instant::now())
        .unwrap()
        .submit(Instant::now())
        .unwrap();
    let shown = Cell::new(false);
    let grant = consents
        .resolve(&proof, &shown, NativeAnswer::default())
        .await
        .unwrap()
        .expect("the remembered approval allows the menu handoff");
    assert!(
        !shown.get(),
        "a remembered menu approval opened the native box"
    );
    assert!(consents
        .store
        .with_authorization(&grant, |_| proof.launch(|| ()))
        .unwrap()
        .unwrap()
        .is_ok());
}

#[tokio::test]
async fn a_remembered_refusal_still_refuses_immediately() {
    for assistant in [true, false] {
        let f = Fixture::new();
        let consents = Consents::remembering(Some(Decision::Refuse));
        let proof = if assistant {
            f.calls.record("12", TOOL);
            f.submit(&f.arm(INVOCATION, "12").unwrap()).unwrap()
        } else {
            f.endpoint
                .arms
                .arm(PLUGIN, COMMAND, Instant::now())
                .unwrap()
                .submit(Instant::now())
                .unwrap()
        };
        let shown = Cell::new(false);
        let refusal = consents
            .resolve(
                &proof,
                &shown,
                NativeAnswer {
                    allowed: true,
                    remember: false,
                },
            )
            .await
            .err()
            .unwrap();
        // No authorization exists, so no launch can be granted for either kind of click.
        assert!(refusal.contains("App handoff consents"), "{refusal}");
        assert!(!shown.get());
        if assistant {
            assert!(proof
                .launch(|| panic!("a remembered assistant refusal launched"))
                .is_err());
        }
    }
}
