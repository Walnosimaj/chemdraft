//! An assistant handoff must match a tool call recorded by the native MCP session: dispatched to
//! the handing-off plugin's shared tool under its current install revision, in a session of the
//! assistant request the arm names. Remembered decisions then apply to it as they do to a menu
//! click. The call's end is ordered with the handoff's final start and with its consent writes,
//! and the end of the assistant request with arming.
use super::super::consent::{Authorization, Decision, Entry};
use super::*;
use crate::{
    app_handoff::{
        arming::{
            self, lock_wait, test_clock, Arm, AssistantArm, ConsentSave, MenuInvocation,
            SaveBoundary, Saving,
        },
        catalog::InstallRevision,
        dialogs::{NativeAnswer, NativePrompt},
        endpoint::{
            arm_assistant_call, authorize_call, resolve_consent, retire_assistant_arm,
            same_revision, save_choice, shared_tool_revision, AssistantInvocationAction,
            AuthorizedCall, InstalledAs,
        },
        identity::ExecutableIdentity,
        wire::Request,
        SavesOrdered, CATALOG_COMMIT,
    },
    assistant_mcp::session::{end_wait, RecordedCalls, ToolCallClaim, ToolCallLife},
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
    install_as(dir, "today");
}

/// Records the plugin in the catalog as installed at `installed_at`. Each value is an install
/// revision of its own, with the same remembered-consent install ID.
fn install_as(dir: &Path, installed_at: &str) {
    fs::write(
        dir.join("installed-plugins.json"),
        json!({"version": 1, "plugins": [{
            "id": PLUGIN, "version": "1.0.0", "stagedPath": format!("installed-plugins/{PLUGIN}"),
            "sourceChecksum": "a".repeat(64), "installedAt": installed_at,
            "handoffInstallId": INSTALL_ID
        }]})
        .to_string(),
    )
    .unwrap();
}

/// What happens to the plugin's installation after a click read it.
#[derive(Clone, Copy, Debug)]
enum Installation {
    Unchanged,
    Reinstalled,
    Removed,
}

impl Installation {
    const ALL: [Self; 3] = [Self::Unchanged, Self::Reinstalled, Self::Removed];

    fn apply(self, catalog: &Path) {
        match self {
            Self::Unchanged => {}
            Self::Reinstalled => install_as(catalog, "later"),
            Self::Removed => fs::write(
                catalog.join("installed-plugins.json"),
                json!({"version": 1, "plugins": []}).to_string(),
            )
            .unwrap(),
        }
    }

    /// The refusal a save reports for this change, if any.
    fn refusal(self) -> Option<&'static str> {
        match self {
            Self::Unchanged => None,
            Self::Reinstalled => Some("installation changed"),
            Self::Removed => Some("no longer installed"),
        }
    }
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

    /// The plugin's installed revision, which the session records with each call to its tool.
    fn revision(&self) -> InstallRevision {
        catalog::load(&self.catalog.0, PLUGIN, true)
            .unwrap()
            .revision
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

    /// The production check of a save (`endpoint::InstalledAs`), with the revision the click's
    /// call read the plugin as now and the catalog read again at the write.
    fn installed_as<'a>(
        &'a self,
        revision: &'a InstallRevision,
    ) -> InstalledAs<'a, impl Fn() -> Result<catalog::Plugin, String> + 'a> {
        InstalledAs {
            revision,
            read: move || catalog::load(&self.catalog.0, PLUGIN, true),
        }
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
            &Installed(self),
        ))
        .unwrap()
        .expect("the remembered approval allows the handoff");
        (invocation, call, proof, grant)
    }
}

/// The production save boundary, reading the plugin from the fixture's catalog.
struct Installed<'a>(&'a Fixture);

impl ConsentSave for Installed<'_> {
    fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
        arm.enter_save(saving, &self.0.revision(), || Ok(self.0.revision()))
    }
}

/// The production save boundary, pausing once it holds the call and the save gate: `at` hears
/// that it got there, and it reads the installed revision as `installed` when `go` hears back.
struct Pausing {
    expected: InstallRevision,
    installed: InstallRevision,
    at: mpsc::Sender<()>,
    go: Mutex<mpsc::Receiver<()>>,
}

impl ConsentSave for Pausing {
    fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
        arm.enter_save(saving, &self.expected, || {
            self.at.send(()).unwrap();
            self.go.lock().unwrap().recv().unwrap();
            Ok(self.installed.clone())
        })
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
        saves: &impl ConsentSave,
    ) -> Result<Option<Authorization>, String> {
        self.resolve_with(
            proof,
            app_id,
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
            saves,
        )
        .await
    }

    async fn resolve_with<F: Future<Output = Result<NativeAnswer, String>>>(
        &self,
        proof: &Submission,
        app_id: &str,
        review: impl FnOnce(bool) -> F,
        saves: &impl ConsentSave,
    ) -> Result<Option<Authorization>, String> {
        resolve_consent(
            &self.store,
            proof,
            self.entry(app_id),
            &stored_target(false),
            "digest".into(),
            INSTALL_ID,
            review,
            saves,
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
        .resolve(
            &proof,
            &app_id,
            &shown,
            NativeAnswer::default(),
            &Installed(&f),
        )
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
        .resolve(
            &proof,
            &app_id,
            &Cell::new(false),
            NativeAnswer::default(),
            &Installed(&f),
        )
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
fn a_call_answered_during_the_final_start_is_answered_only_after_it() {
    let f = Fixture::new(Some(Decision::Allow));
    let (_, _, proof, grant) = f.approved("11");
    let revision = f.revision();
    let (at_start, starting) = mpsc::channel();
    let (go, start) = mpsc::channel::<()>();
    let (waiting, waited) = mpsc::channel();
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
                        "opened"
                    },
                )
            })
        });
        starting.recv().unwrap();
        let answering = scope.spawn(move || {
            end_wait::on_wait(move || waiting.send(()).unwrap());
            f.calls.answer("11");
        });
        // The call is ending, and its answer waits for the start in progress.
        waited.recv().unwrap();
        assert!(!f.calls.answered("11"));
        go.send(()).unwrap();
        assert_eq!(launch.join().unwrap().unwrap(), Some(Ok("opened")));
        answering.join().unwrap();
    });
    assert!(f.calls.answered("11"));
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
        // Nothing holds the call yet, so it is answered at once.
        f.calls.answer("12");
        assert!(f.calls.answered("12"));
        go.send(()).unwrap();
        assert!(launch.join().unwrap().unwrap().unwrap().is_err());
    });
}

#[test]
fn a_call_answered_during_a_consent_save_is_answered_only_after_the_write() {
    let f = Fixture::new(None);
    f.record("13");
    let (proof, app_id) = f.submit(&f.arm(INVOCATION, "13").unwrap()).unwrap();
    let (at, saving) = mpsc::channel();
    let (go, release) = mpsc::channel();
    let (waiting, waited) = mpsc::channel();
    let (commit_waiting, commit_waited) = mpsc::channel();
    let committed = AtomicBool::new(false);
    let saves = Pausing {
        expected: f.revision(),
        installed: f.revision(),
        at,
        go: Mutex::new(release),
    };
    thread::scope(|scope| {
        let (f, proof, app_id, saves, committed) = (&f, &proof, &app_id, &saves, &committed);
        let resolving = scope.spawn(move || {
            let _box = f.endpoint.arms.begin_confirmation(PLUGIN, proof).unwrap();
            block_on(
                f.consents
                    .resolve(proof, app_id, &Cell::new(false), REMEMBER, saves),
            )
        });
        saving.recv().unwrap();
        let answering = scope.spawn(move || {
            end_wait::on_wait(move || waiting.send(()).unwrap());
            f.calls.answer("13");
        });
        let committing = scope.spawn(move || {
            lock_wait::on_wait(move || commit_waiting.send(()).unwrap());
            arming::commit_after_saves(|| committed.store(true, Ordering::SeqCst));
        });
        // The call's end and a catalog commit both wait for the write in progress.
        waited.recv().unwrap();
        commit_waited.recv().unwrap();
        assert!(!f.calls.answered("13"));
        assert!(!committed.load(Ordering::SeqCst));
        go.send(()).unwrap();
        assert!(resolving.join().unwrap().unwrap().is_some());
        answering.join().unwrap();
        committing.join().unwrap();
    });
    assert!(f.calls.answered("13"));
    assert!(committed.load(Ordering::SeqCst));
    assert!(f.consents.remembered());
}

#[test]
fn a_consent_save_after_the_call_ended_or_the_plugin_changed_writes_nothing() {
    // The call is answered between the box's answer and the save.
    struct AnsweredFirst<'a>(&'a Fixture, &'a str);
    impl ConsentSave for AnsweredFirst<'_> {
        fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
            self.0.calls.answer(self.1);
            Installed(self.0).enter(arm, saving)
        }
    }
    let f = Fixture::new(None);
    f.record("14");
    let (proof, app_id) = f.submit(&f.arm(INVOCATION, "14").unwrap()).unwrap();
    let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
    assert!(block_on(f.consents.resolve(
        &proof,
        &app_id,
        &Cell::new(false),
        REMEMBER,
        &AnsweredFirst(&f, "14")
    ))
    .is_err());
    drop(_box);
    assert!(!f.consents.remembered());

    // The plugin was updated while the box was open.
    f.record("15");
    let (proof, app_id) = f.submit(&f.arm(SECOND_INVOCATION, "15").unwrap()).unwrap();
    let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
    let (at, _at) = mpsc::channel();
    let (go, release) = mpsc::channel();
    go.send(()).unwrap();
    let refusal = block_on(f.consents.resolve(
        &proof,
        &app_id,
        &Cell::new(false),
        REMEMBER,
        &Pausing {
            expected: f.revision(),
            installed: InstallRevision::default(),
            at,
            go: Mutex::new(release),
        },
    ))
    .err()
    .unwrap();
    assert!(refusal.contains("installation changed"), "{refusal}");
    assert!(!f.consents.remembered());
    // The click ended with the refusal.
    assert!(proof.assert_pending().is_err());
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
    let (arms, proof, saves) = (&f.endpoint.arms, &proof, Installed(&f));
    let resolved = f.consents.resolve_with(
        proof,
        &app_id,
        move |remembered| async move {
            assert!(!remembered);
            // The native box, as `dialogs::native_choice` holds it: dismissed when the click ends.
            let _box = arms.begin_confirmation(PLUGIN, proof)?;
            let mut ended = proof.invalidated();
            let _ = ended.wait_for(|ended| *ended).await;
            proof.assert_pending().map(|()| REMEMBER)
        },
        &saves,
    );
    let (resolved, ()) = tokio::join!(resolved, async { f.calls.answer("17") });
    assert!(resolved.is_err());
    retired.await.unwrap();
    assert!(!f.consents.remembered());
}

#[test]
fn the_retirement_task_waits_for_a_launch_in_progress_and_then_ends_the_click() {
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
    let (waiting, waited) = mpsc::channel();
    thread::scope(|scope| {
        let (f, proof, grant, revision, retired) = (&f, &proof, &grant, &revision, &retired);
        let launch = scope.spawn(move || {
            f.consents.store.with_authorization(grant, |_| {
                proof.launch_file(
                    revision,
                    || Ok(revision.clone()),
                    || {
                        at_start.send(()).unwrap();
                        start.recv().unwrap();
                    },
                )
            })
        });
        starting.recv().unwrap();
        let answering = scope.spawn(move || {
            end_wait::on_wait(move || waiting.send(()).unwrap());
            f.calls.answer("18");
        });
        waited.recv().unwrap();
        // Neither the answer nor the click's retirement comes while the start runs.
        assert!(!f.calls.answered("18"));
        assert!(!retired.is_finished());
        go.send(()).unwrap();
        assert!(launch.join().unwrap().unwrap().unwrap().is_ok());
        answering.join().unwrap();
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
            &Installed(&f),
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
        .resolve(
            &proof,
            &f.consents.app_id,
            &shown,
            NativeAnswer::default(),
            &Installed(&f),
        )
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
                &Installed(&f),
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
fn the_production_save_check_remembers_a_decision_only_under_the_installation_the_call_read() {
    for assistant in [true, false] {
        for installation in Installation::ALL {
            let case = format!("{installation:?}, assistant click: {assistant}");
            let f = Fixture::new(None);
            let (invocation, _) = f.click(assistant, "31");
            let (proof, app_id) = f.submit(&invocation).unwrap();
            let read = f.revision();
            let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
            installation.apply(&f.catalog.0);
            let saved = block_on(f.consents.resolve(
                &proof,
                &app_id,
                &Cell::new(false),
                REMEMBER,
                &f.installed_as(&read),
            ));
            match installation.refusal() {
                None => {
                    assert!(saved.unwrap().is_some(), "{case}");
                    assert!(f.consents.remembered(), "{case}");
                }
                Some(expected) => {
                    let refusal = saved.err().unwrap();
                    assert!(refusal.contains(expected), "{case}: {refusal}");
                    assert!(!f.consents.remembered(), "{case}");
                    if assistant {
                        // A changed installation ends an assistant click.
                        assert!(proof.assert_pending().is_err(), "{case}");
                    }
                }
            }
        }
    }
}

#[test]
fn a_picker_save_through_the_production_check_refuses_a_changed_installation() {
    for assistant in [true, false] {
        for installation in Installation::ALL {
            let case = format!("{installation:?}, assistant click: {assistant}");
            let f = Fixture::new(None);
            let (_, arm) = f.click(assistant, "32");
            let (_consents, store, path) = store_with_companion();
            let before = fs::read(&path).unwrap();
            let read = f.revision();
            installation.apply(&f.catalog.0);
            let saved = save_choice(
                &f.endpoint.arms,
                PLUGIN,
                &arm,
                &store,
                stored_target(false),
                |_| Some(other_companion()),
                &f.installed_as(&read),
            );
            match installation.refusal() {
                None => {
                    assert!(
                        matches!(&saved, Ok(ChooseResult::Chosen { app }) if app.app_id == APP_ID),
                        "{case}"
                    );
                    // The changed companion was recorded for the build grant.
                    assert_ne!(fs::read(&path).unwrap(), before, "{case}");
                }
                Some(expected) => {
                    let refusal = saved.err().unwrap();
                    assert!(refusal.contains(expected), "{case}: {refusal}");
                    assert_eq!(fs::read(&path).unwrap(), before, "{case}");
                    // A changed installation ends an assistant click, and leaves a menu click to
                    // its own retirements.
                    assert_eq!(*arm.cancellation().borrow(), assistant, "{case}");
                }
            }
        }
    }
}

/// A retirement of a click (`RetiredMidSave`).
#[derive(Clone, Copy, Debug)]
enum Retirement {
    WindowClosed,
    Rearmed,
    Disarmed,
    ConsentRevoked,
    RequestEnded,
    Finished,
    DeadlinePassed,
}

impl Retirement {
    const ASSISTANT: [Self; 6] = [
        Self::WindowClosed,
        Self::Disarmed,
        Self::ConsentRevoked,
        Self::RequestEnded,
        Self::Finished,
        Self::DeadlinePassed,
    ];
    const MENU: [Self; 4] = [
        Self::WindowClosed,
        Self::Rearmed,
        Self::Disarmed,
        Self::ConsentRevoked,
    ];
}

/// The save check of a fixture's click, which retires the click once the save holds the consent
/// lock, the save gate and the call, and before it takes the click's stage and gate. The
/// retirement runs on a thread of its own, which must not wait for any lock the save holds (a
/// wait panics); a deadline passes on the saving thread's own clock.
struct RetiredMidSave<'a> {
    f: &'a Fixture,
    retirement: Retirement,
    invocation: &'a MenuInvocation,
    consent_id: String,
}

impl RetiredMidSave<'_> {
    fn retire(&self, arm: &Arm) {
        let (f, retirement, invocation, consent_id) =
            (self.f, self.retirement, self.invocation, &self.consent_id);
        if let Retirement::DeadlinePassed = retirement {
            test_clock::pass(arm.deadline());
            return;
        }
        thread::scope(|scope| {
            scope.spawn(move || {
                lock_wait::on_wait(move || panic!("{retirement:?} waited for the save"));
                let arms = &f.endpoint.arms;
                match retirement {
                    Retirement::WindowClosed => f.endpoint.discard_menu_invocations(false),
                    Retirement::Rearmed => {
                        drop(arms.arm(PLUGIN, COMMAND, Instant::now()).unwrap());
                    }
                    Retirement::Disarmed => arms.disarm(PLUGIN),
                    Retirement::ConsentRevoked => arms.disarm_consent(PLUGIN, consent_id),
                    Retirement::RequestEnded => arms.end_assistant_request_with(REQUEST, || {
                        f.calls.manager.end_assistant_request(REQUEST);
                    }),
                    Retirement::Finished => arms.finish_assistant(invocation),
                    Retirement::DeadlinePassed => unreachable!(),
                }
            });
        });
    }
}

impl ConsentSave for RetiredMidSave<'_> {
    fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
        let revision = self.f.revision();
        arm.enter_save(saving, &revision, || {
            self.retire(arm);
            Ok(self.f.revision())
        })
    }
}

#[test]
fn a_remembered_decision_is_not_saved_for_a_click_retired_before_the_write() {
    for (assistant, retirements) in [
        (true, &Retirement::ASSISTANT[..]),
        (false, &Retirement::MENU[..]),
    ] {
        for &retirement in retirements {
            let case = format!("{retirement:?}, assistant click: {assistant}");
            let f = Fixture::new(None);
            let (invocation, _) = f.click(assistant, "33");
            let (proof, app_id) = f.submit(&invocation).unwrap();
            let _box = f.endpoint.arms.begin_confirmation(PLUGIN, &proof).unwrap();
            let saves = RetiredMidSave {
                f: &f,
                retirement,
                invocation: &invocation,
                consent_id: f.consents.entry(&app_id).row.consent_id(),
            };
            let _clock = test_clock::freeze(Instant::now());
            let saved =
                block_on(
                    f.consents
                        .resolve(&proof, &app_id, &Cell::new(false), REMEMBER, &saves),
                );
            assert!(saved.is_err(), "{case}");
            assert!(!f.consents.remembered(), "{case}");
        }
    }
}

/// What ends a tool call, or its click, while the click's picker checks a companion.
#[derive(Clone, Copy, Debug)]
enum Ending {
    Answered,
    SessionClosed,
    RequestEnded,
    WindowClosed,
}

#[test]
fn ending_a_call_or_its_click_and_a_catalog_commit_never_wait_for_a_slow_picker_check() {
    for ending in [
        Ending::Answered,
        Ending::SessionClosed,
        Ending::RequestEnded,
        Ending::WindowClosed,
    ] {
        let f = Fixture::new(None);
        let (_, arm) = f.click(true, "34");
        let (_consents, store, path) = store_with_companion();
        let before = fs::read(&path).unwrap();
        let read = f.revision();
        let saves = f.installed_as(&read);
        let (at, checking) = mpsc::channel();
        let (go, checked) = mpsc::channel::<()>();
        thread::scope(|scope| {
            // Owned here, so a failure below drops it and lets the check finish.
            let go = go;
            let (f, arm, store, saves) = (&f, &arm, &store, &saves);
            let picker = scope.spawn(move || {
                let mut first = true;
                let slow_check = move |_: &Row| {
                    // Stands in for the companion's signature check (codesign), which can take
                    // seconds: it lasts until the test lets it finish.
                    if std::mem::take(&mut first) {
                        at.send(()).unwrap();
                        checked.recv().unwrap();
                    }
                    Some(other_companion())
                };
                save_choice(
                    &f.endpoint.arms,
                    PLUGIN,
                    arm,
                    store,
                    stored_target(false),
                    slow_check,
                    saves,
                )
            });
            checking.recv().unwrap();
            // Each of these would have to wait if the check held the arms lock, the click's gate
            // or the call; such a wait panics instead.
            end_wait::on_wait(move || panic!("{ending:?}: the call's end waited for the check"));
            lock_wait::on_wait(move || panic!("{ending:?}: waited for a lock the check held"));
            match ending {
                Ending::Answered => {
                    f.calls.answer("34");
                    assert!(f.calls.answered("34"));
                }
                Ending::SessionClosed => f.calls.manager.close(f.calls.id()),
                Ending::RequestEnded => f.endpoint.arms.end_assistant_request_with(REQUEST, || {
                    f.calls.manager.end_assistant_request(REQUEST);
                }),
                Ending::WindowClosed => f.endpoint.discard_menu_invocations(false),
            }
            // Later waits on this thread, such as the next fixture's for the consent store, which
            // other tests share, are not this check's.
            end_wait::on_wait(|| {});
            lock_wait::on_wait(|| {});
            // A catalog commit, as the filesystem plugin runs it, completes while the check still
            // runs: the check cannot finish before `go`. Other tests share the save gate, so the
            // commit can wait for them; the time limit only keeps a commit that waits for the
            // check from hanging the test.
            let (committed, commit) = mpsc::channel();
            scope.spawn(move || {
                SavesOrdered(()).run(true, |_| ());
                committed.send(()).unwrap();
            });
            let finished = commit.recv_timeout(Duration::from_secs(60));
            go.send(()).unwrap();
            assert!(
                finished.is_ok(),
                "{ending:?}: a catalog commit waited for the check"
            );
            // The click or its call ended before the write, so the choice is not saved.
            assert!(picker.join().unwrap().is_err(), "{ending:?}");
        });
        assert_eq!(fs::read(&path).unwrap(), before, "{ending:?}");
    }
}

#[test]
fn a_catalog_commit_through_the_filesystem_plugin_waits_only_for_a_consent_write_in_progress() {
    assert_eq!(CATALOG_COMMIT, "rename");
    let f = Fixture::new(None);
    let (_, arm) = f.click(false, "35");
    let read = f.revision();
    let (at, writing) = mpsc::channel();
    let (go, write) = mpsc::channel::<()>();
    let written = AtomicBool::new(false);
    thread::scope(|scope| {
        let (arm, read, written) = (&arm, &read, &written);
        let saving = scope.spawn(move || {
            // A consent write in progress: inside its boundary, holding the save gate.
            let boundary = arm
                .enter_save(Saving::Choice, read, || {
                    at.send(()).unwrap();
                    write.recv().unwrap();
                    Ok(read.clone())
                })
                .unwrap();
            written.store(true, Ordering::SeqCst);
            drop(boundary);
        });
        writing.recv().unwrap();
        let waits = std::rc::Rc::new(Cell::new(0));
        let (counted, release) = (waits.clone(), go.clone());
        lock_wait::on_wait(move || {
            counted.set(counted.get() + 1);
            let _ = go.send(());
        });
        let mut filesystem = SavesOrdered(Vec::new());
        // Any other filesystem command runs while the write holds the save gate.
        filesystem.run(false, |calls| calls.push("read"));
        let other_waits = waits.get();
        // A catalog commit waits for the write, then runs.
        let after_write = filesystem.run(true, |calls| {
            calls.push(CATALOG_COMMIT);
            written.load(Ordering::SeqCst)
        });
        // Lets the write finish even if the commit did not wait for it.
        let _ = release.send(());
        saving.join().unwrap();
        assert_eq!(other_waits, 0);
        assert_eq!(waits.get(), 1);
        assert!(after_write);
        assert_eq!(filesystem.0, ["read", CATALOG_COMMIT]);
    });
}
