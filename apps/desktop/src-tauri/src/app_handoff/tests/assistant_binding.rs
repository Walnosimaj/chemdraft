//! An assistant handoff must match a tool call recorded by the native MCP session: dispatched to
//! the handing-off plugin's shared tool under its current install revision, in a session of the
//! assistant request the arm names. Remembered decisions then apply to it as they do to a menu
//! click. The call's end never waits for the handoff: the click stops being live once the call
//! ends, and the end of the assistant request is ordered with arming.
use super::super::consent::{Authorization, Decision, Entry};
use super::*;
use crate::{
    app_handoff::{
        arming::{self, lock_wait, Arm, AssistantArm, MenuInvocation},
        catalog::InstallRevision,
        dialogs::{NativeAnswer, NativePrompt},
        endpoint::{
            arm_assistant_call, authorize_call, resolve_consent, retire_assistant_arm,
            same_revision, shared_tool_revision, AssistantInvocationAction, AuthorizedCall,
        },
        identity::ExecutableIdentity,
        wire::Request,
    },
    assistant_mcp::session::{RecordedCalls, ToolCallClaim, ToolCallLife},
};
use std::{
    future::Future,
    sync::{mpsc, Arc},
    thread,
};

const TOOL: &str = "build_framework";
const INVOCATION: &str = "build_framework-invocation-one";
const SECOND_INVOCATION: &str = "build_framework-invocation-two";
const REQUESTER: &str = "org.chemdraft.assistant";
const REQUEST: &str = "request-one";
const LIMIT: Duration = Duration::from_secs(600);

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
            "sourceChecksum": "a".repeat(64), "installedAt": "today",
            "handoffInstallId": INSTALL_ID
        }]})
        .to_string(),
    )
    .unwrap();
}

/// Runs `future` to completion on a runtime of its own, for a test thread.
fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(future)
}

struct Fixture {
    catalog: TestDir,
    endpoint: Arc<Endpoint>,
    calls: Arc<RecordedCalls>,
    consents: Consents,
}

impl Fixture {
    fn new(decision: Option<Decision>) -> Self {
        let catalog = TestDir::new();
        install(&catalog.0);
        let endpoint = Endpoint::default();
        endpoint
            .arms
            .retain_menu_commands([(COMMAND.into(), true)].into());
        Self {
            catalog,
            endpoint: Arc::new(endpoint),
            calls: Arc::new(RecordedCalls::new(REQUESTER, REQUEST)),
            consents: Consents::remembering(decision),
        }
    }

    /// The plugin as installed.
    fn plugin(&self) -> catalog::Plugin {
        catalog::load(&self.catalog.0, PLUGIN, true).unwrap()
    }

    /// The plugin's installed revision, which the session records with each call to its tool.
    fn revision(&self) -> InstallRevision {
        self.plugin().revision
    }

    /// Records the assistant's call `mcp_request_id` of the plugin's shared tool.
    fn record(&self, mcp_request_id: &str) {
        self.calls
            .record(mcp_request_id, TOOL, PLUGIN, self.revision());
    }

    /// The endpoint's arming for the assistant request `request`, with `claim` standing in for
    /// the native session lookup.
    fn arm_with(
        &self,
        request: &str,
        invocation_id: &str,
        quitting: bool,
        claim: impl FnOnce(&str, &InstallRevision) -> Result<ToolCallLife, String>,
    ) -> Result<(MenuInvocation, ToolCallLife), String> {
        arm_assistant_call(
            &self.endpoint,
            &AssistantArm {
                plugin_id: PLUGIN,
                request_id: request,
                invocation_id,
                timeout: LIMIT,
            },
            Instant::now(),
            || quitting,
            |id| catalog::load(&self.catalog.0, id, true),
            claim,
        )
    }

    /// Arms as the endpoint does for the webview's ids: `session`'s call `mcp_request_id`, for
    /// the assistant request `request`, which the arm and the claim both name.
    fn arm_in(
        &self,
        session: &RecordedCalls,
        request: &str,
        invocation_id: &str,
        mcp_request_id: &str,
    ) -> Result<(MenuInvocation, ToolCallLife), String> {
        self.arm_with(request, invocation_id, false, |tool, revision| {
            session.claim(
                &ToolCallClaim {
                    session_id: session.id(),
                    mcp_request_id,
                    assistant_request_id: request,
                    owner: PLUGIN,
                    tool,
                },
                same_revision(revision),
            )
        })
    }

    fn arm(&self, invocation_id: &str, mcp_request_id: &str) -> Result<MenuInvocation, String> {
        self.arm_in(&self.calls, REQUEST, invocation_id, mcp_request_id)
            .map(|(invocation, _)| invocation)
    }

    /// A click as a plugin call sees it: an assistant click bound to the recorded call
    /// `mcp_request_id`, or the plugin's menu click, begun as the document relay begins it.
    fn click(&self, assistant: bool, mcp_request_id: &str) -> (MenuInvocation, Arc<Arm>) {
        let invocation = if assistant {
            self.record(mcp_request_id);
            self.arm(INVOCATION, mcp_request_id).unwrap()
        } else {
            let invocation = self
                .endpoint
                .arms
                .arm(PLUGIN, COMMAND, Instant::now())
                .unwrap()
                .invocation(PLUGIN);
            self.endpoint
                .arms
                .begin(&invocation, Instant::now())
                .unwrap();
            invocation
        };
        let arm = self
            .endpoint
            .arms
            .for_call(&invocation, Instant::now(), false)
            .unwrap();
        (invocation, arm)
    }

    /// Claims the click with a send of the consent store's app, as the plugin does, and returns
    /// the submission with the app id its request names.
    fn submit(&self, invocation: &MenuInvocation) -> Result<(Submission, String), String> {
        let payload = json!({
            "invocation": invocation,
            "method": "sendFile",
            "request": {"appId": self.consents.app_id, "fileName": "drawing", "extension": "xyz", "text": XYZ}
        });
        let AuthorizedCall {
            request,
            submission,
            ..
        } = authorize_call(&self.endpoint.arms, payload, Instant::now())?;
        let Request::Send(send) = request else {
            panic!("a send request");
        };
        Ok((submission.expect("a send claims its click"), send.app_id))
    }

    /// Arms, claims and resolves a remembered approval for the recorded call `mcp_request_id`.
    fn approved(
        &self,
        mcp_request_id: &str,
    ) -> (MenuInvocation, ToolCallLife, Submission, Authorization) {
        self.record(mcp_request_id);
        let (invocation, call) = self
            .arm_in(&self.calls, REQUEST, INVOCATION, mcp_request_id)
            .unwrap();
        let (proof, app_id) = self.submit(&invocation).unwrap();
        let grant = block_on(self.consents.resolve(
            &proof,
            &app_id,
            &Cell::new(false),
            NativeAnswer::default(),
        ))
        .unwrap()
        .expect("the remembered approval allows the handoff");
        (invocation, call, proof, grant)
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
                    &consents.entry(&consents.app_id),
                    &stored_target(false),
                    "digest".into(),
                    INSTALL_ID,
                    decision,
                )
                .unwrap();
        }
        consents
    }

    fn entry(&self, app_id: &str) -> Entry {
        self.store.get(PLUGIN, app_id, None).unwrap().unwrap()
    }

    /// Whether a decision is remembered for the app.
    fn remembered(&self) -> bool {
        let row = self.entry(&self.app_id).row;
        row.granted || row.refused
    }

    /// Resolves consent for the app `app_id`, the submitted request's, through the production
    /// review: `shown` records whether the native box would have opened, and `answer` is the
    /// user's click in it.
    async fn resolve(
        &self,
        proof: &Submission,
        app_id: &str,
        shown: &Cell<bool>,
        answer: NativeAnswer,
    ) -> Result<Option<Authorization>, String> {
        self.resolve_with(proof, app_id, |remembered| {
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
        })
        .await
    }

    async fn resolve_with<F: Future<Output = Result<NativeAnswer, String>>>(
        &self,
        proof: &Submission,
        app_id: &str,
        review: impl FnOnce(bool) -> F,
    ) -> Result<Option<Authorization>, String> {
        resolve_consent(
            &self.store,
            proof,
            self.entry(app_id),
            &stored_target(false),
            "digest".into(),
            INSTALL_ID,
            review,
        )
        .await
    }
}

const REMEMBER: NativeAnswer = NativeAnswer {
    allowed: true,
    remember: true,
};

#[test]
fn an_assistant_handoff_with_no_recorded_tool_call_does_not_arm() {
    let f = Fixture::new(None);
    // Nothing recorded under this id.
    let refusal = f.arm(INVOCATION, "1").err().unwrap();
    assert!(refusal.contains("assistant's own tool call"), "{refusal}");

    // A recorded call that reaches no other plugin's shared tool.
    f.calls.record_unshared("2");
    assert!(f.arm(INVOCATION, "2").is_err());

    // A session that is not the native one.
    assert!(f
        .arm_with(REQUEST, INVOCATION, false, |tool, revision| {
            f.calls
                .manager
                .claim_tool_call(
                    &ToolCallClaim {
                        session_id: "missing",
                        mcp_request_id: "2",
                        assistant_request_id: REQUEST,
                        owner: PLUGIN,
                        tool,
                    },
                    same_revision(revision),
                )
                .map_err(|error| error.message().to_owned())
        })
        .is_err());

    // A call already answered.
    f.record("3");
    f.calls.answer("3");
    assert!(f.arm(INVOCATION, "3").is_err());

    // A call in a session of the handing-off plugin itself.
    let own = f.calls.beside("own-session", PLUGIN, REQUEST);
    own.record("4", TOOL, PLUGIN, f.revision());
    assert!(f.arm_in(&own, REQUEST, INVOCATION, "4").is_err());

    // None of the refusals left an arm behind: the same invocation still arms for a recorded call.
    f.record("5");
    let invocation = f.arm(INVOCATION, "5").unwrap();
    assert!(f.submit(&invocation).is_ok());
}

#[test]
fn a_recorded_tool_call_backs_one_handoff_and_a_refused_arming_does_not_spend_it() {
    let f = Fixture::new(None);
    f.record("7");
    // Refused before the call is consulted, so the call stays available.
    assert_eq!(
        f.arm_with(REQUEST, INVOCATION, true, |_, _| panic!(
            "claimed while quitting"
        ))
        .err()
        .as_deref(),
        Some("ChemDraft is quitting.")
    );
    assert!(f.arm("render-invocation-one", "7").is_err());
    let first = f.arm(INVOCATION, "7").unwrap();
    let refusal = f.arm(SECOND_INVOCATION, "7").err().unwrap();
    assert!(
        refusal.contains("already started an app handoff"),
        "{refusal}"
    );
    assert!(f.submit(&first).is_ok());
}

#[test]
fn a_claim_matches_the_session_request_owner_and_revision_of_the_dispatch() {
    let f = Fixture::new(None);
    let second = f.calls.beside("second-session", REQUESTER, "request-two");
    // Each session numbers its own calls, so both carry a call "1".
    f.record("1");
    second.record("1", TOOL, PLUGIN, f.revision());

    // A live call in a session of another assistant request than the one the arm names.
    for (session, request) in [(&second, REQUEST), (&*f.calls, "request-two")] {
        let refusal = f.arm_in(session, request, INVOCATION, "1").err().unwrap();
        assert!(refusal.contains("assistant's own tool call"), "{refusal}");
    }
    // A call recorded only in another session.
    second.record("2", TOOL, PLUGIN, f.revision());
    assert!(f.arm(INVOCATION, "2").is_err());
    // A tool of the same name, dispatched to another plugin.
    f.calls.record("3", TOOL, OTHER_PLUGIN, f.revision());
    assert!(f.arm(INVOCATION, "3").is_err());
    // The plugin's installation changed after the call was dispatched.
    f.calls
        .record("4", TOOL, PLUGIN, InstallRevision::default());
    let refusal = f.arm(INVOCATION, "4").err().unwrap();
    assert!(refusal.contains("installation changed"), "{refusal}");

    // Each session's own call arms, for its own request.
    assert!(f.arm(INVOCATION, "1").is_ok());
    assert!(f
        .arm_in(&second, "request-two", SECOND_INVOCATION, "1")
        .is_ok());
}

#[test]
fn ending_an_assistant_request_retires_its_clicks_and_refuses_its_calls() {
    let f = Fixture::new(None);
    let other = f.calls.beside("second-session", REQUESTER, "request-two");
    f.record("1");
    f.record("2");
    other.record("1", TOOL, PLUGIN, f.revision());
    let armed = f.arm(INVOCATION, "1").unwrap();

    f.endpoint.arms.end_assistant_request_with(REQUEST, || {
        f.calls.manager.end_assistant_request(REQUEST);
    });
    // The click armed for the request ended with it.
    assert!(f.submit(&armed).is_err());
    // A pending call of the request was never armed, and now never can be.
    let refusal = f.arm(SECOND_INVOCATION, "2").err().unwrap();
    assert!(refusal.contains("request ended"), "{refusal}");
    // Another request's call is unaffected.
    assert!(f
        .arm_in(&other, "request-two", SECOND_INVOCATION, "1")
        .is_ok());
}

#[test]
fn ending_an_assistant_request_waits_for_an_arming_claiming_its_call_and_then_retires_it() {
    let f = Fixture::new(None);
    f.record("1");
    f.record("2");
    let (at_claim, claiming) = mpsc::channel();
    let (go, claim) = mpsc::channel::<()>();
    let (waiting, waited) = mpsc::channel();
    let armed = thread::scope(|scope| {
        let f = &f;
        let arming = scope.spawn(move || {
            f.arm_with(REQUEST, INVOCATION, false, |tool, revision| {
                // Paused inside the claim, with the arms lock held.
                at_claim.send(()).unwrap();
                claim.recv().unwrap();
                f.calls.claim(
                    &ToolCallClaim {
                        session_id: f.calls.id(),
                        mcp_request_id: "1",
                        assistant_request_id: REQUEST,
                        owner: PLUGIN,
                        tool,
                    },
                    same_revision(revision),
                )
            })
        });
        claiming.recv().unwrap();
        let ending = scope.spawn(move || {
            lock_wait::on_wait(move || waiting.send(()).unwrap());
            f.endpoint.arms.end_assistant_request_with(REQUEST, || {
                f.calls.manager.end_assistant_request(REQUEST);
            });
        });
        // The request's end waits for the arming in progress.
        waited.recv().unwrap();
        go.send(()).unwrap();
        let (armed, _) = arming.join().unwrap().unwrap();
        ending.join().unwrap();
        armed
    });
    // The arming completed first, so the request's end retired its click.
    assert!(f.submit(&armed).is_err());
    let refusal = f.arm(SECOND_INVOCATION, "2").err().unwrap();
    assert!(refusal.contains("request ended"), "{refusal}");
}

#[tokio::test]
async fn an_assistant_handoff_backed_by_a_recorded_call_keeps_a_remembered_approval() {
    let f = Fixture::new(Some(Decision::Allow));
    f.record("8");
    let (proof, app_id) = f.submit(&f.arm(INVOCATION, "8").unwrap()).unwrap();
    assert_eq!(app_id, f.consents.app_id);
    let shown = Cell::new(false);
    let grant = f
        .consents
        .resolve(&proof, &app_id, &shown, NativeAnswer::default())
        .await
        .unwrap()
        .expect("the remembered approval allows the handoff");
    assert!(!shown.get(), "a remembered approval opened the native box");
    assert!(f
        .consents
        .store
        .with_authorization(&grant, |_| proof.launch(|| ()))
        .unwrap()
        .unwrap()
        .is_ok());
}

#[tokio::test]
async fn an_assistant_handoff_ends_with_its_tool_call() {
    let f = Fixture::new(Some(Decision::Allow));
    f.record("9");
    let invocation = f.arm(INVOCATION, "9").unwrap();
    let (proof, app_id) = f.submit(&invocation).unwrap();
    let grant = f
        .consents
        .resolve(&proof, &app_id, &Cell::new(false), NativeAnswer::default())
        .await
        .unwrap()
        .unwrap();
    // The assistant's call is answered before the launch.
    f.calls.answer("9");
    assert!(f
        .consents
        .store
        .with_authorization(&grant, |_| proof
            .launch(|| panic!("launched after its tool call ended")))
        .unwrap()
        .unwrap()
        .is_err());
    drop(proof);
    assert!(f.submit(&invocation).is_err());

    // Ended before submission: the click cannot be claimed at all.
    f.record("10");
    let invocation = f.arm(SECOND_INVOCATION, "10").unwrap();
    f.calls.answer("10");
    assert!(f.submit(&invocation).is_err());
}

#[test]
fn a_call_answered_while_a_launch_waits_for_the_install_gate_starts_nothing() {
    let f = Fixture::new(Some(Decision::Allow));
    let (_, _, proof, grant) = f.approved("12");
    let revision = f.revision();
    let (at_read, reading) = mpsc::channel();
    let (go, read) = mpsc::channel::<()>();
    thread::scope(|scope| {
        let (f, proof, grant, revision) = (&f, &proof, &grant, &revision);
        let launch = scope.spawn(move || {
            f.consents.store.with_authorization(grant, |_| {
                proof.launch_file(
                    revision,
                    || {
                        // Paused at the final install check, before the start.
                        at_read.send(()).unwrap();
                        read.recv().unwrap();
                        Ok(revision.clone())
                    },
                    || panic!("started after its tool call was answered"),
                )
            })
        });
        reading.recv().unwrap();
        // Answering never waits for the launch.
        f.calls.answer("12");
        assert!(f.calls.answered("12"));
        go.send(()).unwrap();
        assert!(launch.join().unwrap().unwrap().unwrap().is_err());
    });
}

#[tokio::test]
async fn the_retirement_task_dismisses_an_open_picker_when_the_call_is_answered() {
    let f = Fixture::new(None);
    f.record("16");
    let (invocation, call) = f.arm_in(&f.calls, REQUEST, INVOCATION, "16").unwrap();
    let arm = f
        .endpoint
        .arms
        .for_call(&invocation, Instant::now(), false)
        .unwrap();
    let endpoint = f.endpoint.clone();
    let retired = tokio::spawn(retire_assistant_arm(
        call,
        Instant::now() + LIMIT,
        move || endpoint.arms.finish_assistant(&invocation),
    ));
    let picked = picker::while_armed(&arm, |(dismissed, _)| async move {
        // A native picker stays open until it is dismissed.
        let _ = dismissed.await;
        Ok(Some(PathBuf::from("chosen after dismissal")))
    });
    let (picked, ()) = tokio::join!(picked, async { f.calls.answer("16") });
    assert!(picked.is_err());
    retired.await.unwrap();
    assert!(f
        .endpoint
        .arms
        .save_picker_choice(PLUGIN, &arm, || -> Result<(), String> {
            panic!("saved a choice after the call ended")
        })
        .is_err());
}

#[tokio::test]
async fn the_retirement_task_closes_an_open_confirmation_when_the_call_is_answered() {
    let f = Fixture::new(None);
    f.record("17");
    let (invocation, call) = f.arm_in(&f.calls, REQUEST, INVOCATION, "17").unwrap();
    let (proof, app_id) = f.submit(&invocation).unwrap();
    let endpoint = f.endpoint.clone();
    let retired = tokio::spawn(retire_assistant_arm(
        call,
        Instant::now() + LIMIT,
        move || endpoint.arms.finish_assistant(&invocation),
    ));
    let (arms, proof) = (&f.endpoint.arms, &proof);
    let resolved = f
        .consents
        .resolve_with(proof, &app_id, move |remembered| async move {
            assert!(!remembered);
            // The native box, as `dialogs::native_choice` holds it: dismissed when the click ends.
            let _box = arms.begin_confirmation(PLUGIN, proof)?;
            let mut ended = proof.invalidated();
            let _ = ended.wait_for(|ended| *ended).await;
            proof.assert_pending().map(|()| REMEMBER)
        });
    let (resolved, ()) = tokio::join!(resolved, async { f.calls.answer("17") });
    assert!(resolved.is_err());
    retired.await.unwrap();
    assert!(!f.consents.remembered());
}

#[test]
fn a_call_answered_during_a_start_is_answered_at_once_and_its_click_ends_after_the_start() {
    let f = Fixture::new(Some(Decision::Allow));
    let (invocation, call, proof, grant) = f.approved("18");
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let endpoint = f.endpoint.clone();
    let retired = runtime.spawn(retire_assistant_arm(
        call,
        Instant::now() + LIMIT,
        move || endpoint.arms.finish_assistant(&invocation),
    ));
    let revision = f.revision();
    let (at_start, starting) = mpsc::channel();
    let (go, start) = mpsc::channel::<()>();
    thread::scope(|scope| {
        let (f, proof, grant, revision) = (&f, &proof, &grant, &revision);
        let launch = scope.spawn(move || {
            f.consents.store.with_authorization(grant, |_| {
                proof.launch_file(
                    revision,
                    || Ok(revision.clone()),
                    || {
                        // Paused inside the start, as a spawn, a Windows resume or an open is.
                        at_start.send(()).unwrap();
                        start.recv().unwrap();
                    },
                )
            })
        });
        starting.recv().unwrap();
        // The answer is delivered while the start is still running.
        f.calls.answer("18");
        assert!(f.calls.answered("18"));
        go.send(()).unwrap();
        assert!(launch.join().unwrap().unwrap().unwrap().is_ok());
    });
    runtime.block_on(retired).unwrap();
    // The click ended with its call: no later step, attempt or open starts.
    assert!(proof
        .start_if_live(|| panic!("a later start after the call ended"))
        .is_none());
    assert!(proof.assert_used().is_err());
}

#[tokio::test]
async fn an_assistant_handoff_without_a_remembered_decision_asks_in_the_native_box() {
    let f = Fixture::new(None);
    f.record("19");
    let (proof, app_id) = f.submit(&f.arm(INVOCATION, "19").unwrap()).unwrap();
    let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
    let shown = Cell::new(false);
    let grant = f
        .consents
        .resolve(
            &proof,
            &app_id,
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
    let f = Fixture::new(Some(Decision::Allow));
    let proof = f
        .endpoint
        .arms
        .arm(PLUGIN, COMMAND, Instant::now())
        .unwrap()
        .submit(Instant::now())
        .unwrap();
    let shown = Cell::new(false);
    let grant = f
        .consents
        .resolve(&proof, &f.consents.app_id, &shown, NativeAnswer::default())
        .await
        .unwrap()
        .expect("the remembered approval allows the menu handoff");
    assert!(
        !shown.get(),
        "a remembered menu approval opened the native box"
    );
    assert!(f
        .consents
        .store
        .with_authorization(&grant, |_| proof.launch(|| ()))
        .unwrap()
        .unwrap()
        .is_ok());
}

#[tokio::test]
async fn a_remembered_refusal_still_refuses_immediately() {
    for assistant in [true, false] {
        let f = Fixture::new(Some(Decision::Refuse));
        let (proof, app_id) = if assistant {
            f.record("20");
            f.submit(&f.arm(INVOCATION, "20").unwrap()).unwrap()
        } else {
            let proof = f
                .endpoint
                .arms
                .arm(PLUGIN, COMMAND, Instant::now())
                .unwrap()
                .submit(Instant::now())
                .unwrap();
            (proof, f.consents.app_id.clone())
        };
        let shown = Cell::new(false);
        let refusal = f
            .consents
            .resolve(
                &proof,
                &app_id,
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

#[test]
fn a_shared_tool_declared_by_two_companions_belongs_to_neither() {
    let f = Fixture::new(None);
    // A second companion, read from the same package, declares the same tool when `declared`.
    let read = |declared: bool| {
        let catalog = &f.catalog.0;
        move |id: &str| match id {
            OTHER_PLUGIN if declared => catalog::load(catalog, PLUGIN, true),
            OTHER_PLUGIN => Err("The app handoff plugin is no longer installed.".into()),
            id => catalog::load(catalog, id, true),
        }
    };
    let companions = [PLUGIN, OTHER_PLUGIN];
    let refusal = shared_tool_revision(PLUGIN, TOOL, companions, read(true))
        .err()
        .unwrap();
    assert!(refusal.contains("only one plugin declares"), "{refusal}");
    assert!(shared_tool_revision(PLUGIN, TOOL, companions, read(false)) == Ok(f.revision()));
    let refusal = shared_tool_revision(PLUGIN, "render", companions, read(false))
        .err()
        .unwrap();
    assert!(
        refusal.contains("declared shared assistant tool"),
        "{refusal}"
    );
}

#[test]
fn the_arm_action_the_host_sends_carries_the_native_call_ids() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../src/appHandoff/__fixtures__/assistant-invocation-actions.json"
    ))
    .unwrap();
    let parse = |action: Value| serde_json::from_value::<AssistantInvocationAction>(action);
    let Ok(AssistantInvocationAction::Arm {
        plugin_id,
        request_id,
        invocation_id,
        timeout_ms,
        mcp_session_id,
        mcp_request_id,
    }) = parse(fixture["arm"].clone())
    else {
        panic!("the host's arm action does not deserialize");
    };
    assert_eq!(plugin_id, PLUGIN);
    assert_eq!(request_id, REQUEST);
    assert_eq!(arming::assistant_tool_name(&invocation_id), Some(TOOL));
    assert_eq!(timeout_ms, 600_000);
    assert_eq!(mcp_session_id, "0123456789abcdef0123456789abcdef");
    assert_eq!(mcp_request_id, "7");
    // Both native ids are required, and nothing beyond the contract is accepted.
    for field in ["mcpSessionId", "mcpRequestId"] {
        let mut action = fixture["arm"].clone();
        action.as_object_mut().unwrap().remove(field);
        assert!(parse(action).is_err(), "{field} was optional");
    }
    let mut action = fixture["arm"].clone();
    action["tool"] = json!(TOOL);
    assert!(parse(action).is_err());
    assert!(matches!(
        parse(fixture["endRequest"].clone()),
        Ok(AssistantInvocationAction::EndRequest { request_id }) if request_id == REQUEST
    ));
}

/// A companion other than the one the stored build grant approved.
fn other_companion() -> ExecutableIdentity {
    serde_json::from_value(json!({"path": "test-companion", "sha256": "d".repeat(64)})).unwrap()
}

/// A consent store with the plugin's send and build grants for one app, the build grant approving
/// a companion; and the store's file.
fn store_with_companion() -> (TestDir, Store, PathBuf) {
    let dir = TestDir::new();
    let store = Store::new(&dir.0);
    allow_send_and_build(&store);
    let path = dir.0.join("app-handoff").join("consents.json");
    (dir, store, path)
}

#[test]
fn a_claimed_click_stops_being_live_once_its_call_ends_without_waiting_for_retirement() {
    // The recorded call is answered by the host, or its session closes. (The MCP tests cover the
    // caller's cancellation and disconnect.)
    for closed in [false, true] {
        let f = Fixture::new(None);
        let (invocation, arm) = f.click(true, "36");
        if closed {
            f.calls.manager.close(f.calls.id());
        } else {
            f.calls.answer("36");
        }
        // No retirement has run: the click is still registered, and is refused anyway.
        let refusal = f
            .endpoint
            .arms
            .for_call(&invocation, Instant::now(), false)
            .err()
            .unwrap();
        assert!(refusal.contains("native menu"), "{refusal}");
        assert!(f.submit(&invocation).is_err());
        assert!(arm.verify_install(Ok(f.plugin())).is_err());
    }
}

#[test]
fn a_call_answered_during_a_picker_save_is_answered_at_once_and_the_choice_is_not_saved() {
    let f = Fixture::new(None);
    let (_, arm) = f.click(true, "37");
    let (_consents, store, path) = store_with_companion();
    let before = fs::read(&path).unwrap();
    let (at, checking) = mpsc::channel();
    let (go, checked) = mpsc::channel::<()>();
    let (answered, answer) = mpsc::channel();
    thread::scope(|scope| {
        let (f, arm, store) = (&f, &arm, &store);
        let picker = scope.spawn(move || {
            let mut first = true;
            // Stands in for the companion's signature check (codesign), which can take seconds.
            let slow_check = move |_: &Row| {
                if std::mem::take(&mut first) {
                    at.send(()).unwrap();
                    checked.recv().unwrap();
                }
                Some(other_companion())
            };
            f.endpoint.arms.save_picker_choice(PLUGIN, arm, || {
                arm.pick(store, PLUGIN, stored_target(false), slow_check)
                    .map_err(|error| error.to_string())
            })
        });
        checking.recv().unwrap();
        scope.spawn(move || {
            f.calls.answer("37");
            answered.send(f.calls.answered("37")).unwrap();
        });
        // The answer is delivered while the check still runs: it cannot finish before `go`.
        let delivered = answer.recv_timeout(Duration::from_secs(60));
        go.send(()).unwrap();
        assert_eq!(delivered, Ok(true));
        // The call ended before the write, so the choice is not saved.
        assert_eq!(picker.join().unwrap(), Ok(None));
    });
    assert_eq!(fs::read(&path).unwrap(), before);
}
