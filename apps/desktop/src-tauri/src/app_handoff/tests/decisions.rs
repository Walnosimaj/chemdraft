use super::super::consent::Decision;
use super::*;
use crate::app_handoff::{dialogs::NativeAnswer, endpoint::resolve_consent};

fn submission(state: &State, assistant: bool) -> Submission {
    let now = Instant::now();
    let arm = if assistant {
        let invocation = state
            .arm_assistant(
                PLUGIN,
                "request-one",
                "build_framework-invocation-one",
                now,
                Duration::from_secs(600),
                installed_revision,
            )
            .unwrap();
        state.for_call(&invocation, now, true).unwrap()
    } else {
        state.arm(PLUGIN, COMMAND, now).unwrap()
    };
    arm.submit(now).unwrap()
}

#[test]
fn remembered_approval_consumes_the_click_without_a_box_or_launch() {
    for assistant in [true, false] {
        let state = State::default();
        let proof = submission(&state, assistant);
        let arm = proof.0.clone();
        proof.record_consent(true).unwrap();
        drop(proof);
        assert!(arm.submit(Instant::now()).is_err());
    }
}

#[cfg(any(target_os = "macos", windows))]
#[tokio::test]
async fn separate_choose_and_send_menu_clicks_reach_first_consent() {
    use crate::app_handoff::{
        endpoint::{authorize_call, load_target, target_status},
        MenuInvocation,
    };

    let dir = TestDir::new();
    let (platform, path, _) = {
        let _guard = companion_test_guard();
        install_stub(&dir.0)
    };
    let store = Store::new(&dir.0);
    let host = Endpoint::default();
    let click = |command| {
        let invocation = host
            .arm_click(PLUGIN, command, Instant::now(), || false)
            .unwrap()
            .unwrap();
        host.arms.begin(&invocation, Instant::now()).unwrap();
        invocation
    };
    let call = |invocation: &MenuInvocation, method: &str, request: Value| {
        authorize_call(
            &host.arms,
            json!({"invocation": invocation, "method": method, "request": request}),
            Instant::now(),
        )
        .unwrap()
    };
    let choose = click("plugin.crystalBuilder.chooseApp");
    assert!(call(
        &choose,
        "chooseApp",
        json!({"purpose":"Choose Crystal Builder."})
    )
    .submission
    .is_none());
    let arm = host.arms.for_call(&choose, Instant::now(), false).unwrap();
    let chosen = App::read(platform, &path, None).unwrap();
    let app_id = host
        .arms
        .save_picker_choice(PLUGIN, &arm, || {
            arm.pick(&store, PLUGIN, chosen, |_| None)
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "Picker arm expired.".into())
        })
        .unwrap();
    host.arms.finish(&choose);

    let send = click("plugin.crystalBuilder.sendMolecule");
    assert!(call(&send, "status", json!({"appId":app_id}))
        .submission
        .is_none());
    assert!(target_status(platform, &store.for_app(PLUGIN, &app_id).unwrap(), |_| None).available);
    let proof = call(
        &send,
        "sendFile",
        json!({"appId":app_id, "extension":"cif", "fileName":"model", "text":"data_model"}),
    )
    .submission
    .unwrap();
    let entry = store.get(PLUGIN, &app_id, None).unwrap().unwrap();
    assert!(!entry.row.granted && entry.row.template_digest.is_empty());
    let target = load_target(platform, &entry.row, None).unwrap();
    let result = resolve_consent(
        &store,
        &proof,
        entry,
        &target,
        "digest".into(),
        INSTALL_ID,
        |remembered| {
            assert!(!remembered);
            async {
                let _dialog = host.arms.begin_confirmation(PLUGIN, &proof)?;
                Ok(NativeAnswer::default())
            }
        },
        &SameInstall,
    )
    .await
    .unwrap();
    assert!(result.is_none());
    host.arms.finish(&send);
}

#[tokio::test]
async fn unchecked_answers_ask_again_and_allow_only_the_current_invocation() {
    for build in [false, true] {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let app_id = store.pick(PLUGIN, stored_target(false), |_| None).unwrap();
        let target = stored_target(build);
        let operation = build.then_some("mofBuild");
        for allowed in [true, false, true] {
            let state = State::default();
            let proof = submission(&state, true);
            let entry = store.get(PLUGIN, &app_id, operation).unwrap().unwrap();
            let result = resolve_consent(
                &store,
                &proof,
                entry,
                &target,
                "digest".into(),
                INSTALL_ID,
                |remembered| {
                    assert!(!remembered);
                    async {
                        let _dialog = state.begin_confirmation(PLUGIN, &proof)?;
                        Ok(NativeAnswer {
                            allowed,
                            remember: false,
                        })
                    }
                },
                &SameInstall,
            )
            .await
            .unwrap();
            assert_eq!(result.is_some(), allowed);
            if let Some(grant) = result {
                assert!(store
                    .with_authorization(&grant, |_| proof.launch(|| ()))
                    .unwrap()
                    .unwrap()
                    .is_ok());
            }
            assert!(store.list().unwrap().is_empty());
        }
    }
}

#[tokio::test]
async fn one_time_build_approval_cannot_launch_after_its_consent_changes() {
    for change in ["uninstall", "revoke", "remember allow", "remember refuse"] {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let app_id = store.pick(PLUGIN, stored_target(false), |_| None).unwrap();
        let target = stored_target(true);
        let entry = || {
            store
                .get(PLUGIN, &app_id, Some("mofBuild"))
                .unwrap()
                .unwrap()
        };
        let old = (change == "revoke").then(|| {
            // An existing row with a previous pipeline digest also needs a fresh confirmation.
            store
                .replace(&entry(), &target, "old digest".into(), INSTALL_ID)
                .unwrap()
        });
        let state = State::default();
        let proof = submission(&state, false);
        let grant = resolve_consent(
            &store,
            &proof,
            entry(),
            &target,
            "current digest".into(),
            INSTALL_ID,
            |remembered| {
                assert!(!remembered);
                async {
                    let _dialog = state.begin_confirmation(PLUGIN, &proof)?;
                    Ok(NativeAnswer {
                        allowed: true,
                        remember: false,
                    })
                }
            },
            &SameInstall,
        )
        .await
        .unwrap()
        .unwrap();
        assert!(store.with_authorization(&grant, |_| ()).unwrap().is_some());

        match change {
            "uninstall" => store.clear(PLUGIN).unwrap(),
            "revoke" => {
                store.revoke(PLUGIN, &old.unwrap().consent_id()).unwrap();
            }
            _ => {
                let decision = if change == "remember allow" {
                    Decision::Allow
                } else {
                    Decision::Refuse
                };
                store
                    .remember(
                        &entry(),
                        &target,
                        "current digest".into(),
                        INSTALL_ID,
                        decision,
                    )
                    .unwrap();
            }
        }
        proof.assert_pending().unwrap();
        assert!(store
            .with_authorization(&grant, |_| proof
                .launch(|| panic!("stale one-time approval launched after {change}")))
            .unwrap()
            .is_none());
    }
}

#[tokio::test]
async fn remembered_menu_build_still_reviews_the_combination_and_checks_the_dialog_budget() {
    let dir = TestDir::new();
    let store = Store::new(&dir.0);
    let (_, saved) = allow_send_and_build(&store);
    let pipeline = pipeline();
    let details = dialogs::BuildDetails::default();
    let target = stored_target(true);
    let plugin_name = "Crystal Builder";
    for (warnings, cancel) in [
        (vec![], false),
        (vec![], true),
        (vec!["🧪".repeat(300); 20], false),
    ] {
        let state = State::default();
        let proof = submission(&state, false);
        let entry = store
            .get(PLUGIN, APP_ID, Some("mofBuild"))
            .unwrap()
            .unwrap();
        let chosen = Cell::new(None);
        let prepare = async {
            let snapshot = dialogs::confirmation_snapshot(
                &pipeline,
                &target.name,
                plugin_name,
                "small",
                &details,
                &warnings,
                None,
            )?;
            assert_eq!(snapshot["suggestedCombination"], "small");
            assert!(Action::Confirm {
                combination_id: "large".into()
            }
            .valid_for(&snapshot));
            proof.show_box()?;
            if cancel {
                return Ok(None);
            }
            chosen.set(Some("large"));
            Ok(Some(dialogs::NativePrompt::build(
                &target.name,
                &target.path,
                plugin_name,
                1,
                BuildOutput::None,
                String::new(),
            )))
        };
        let result = resolve_consent(
            &store,
            &proof,
            entry,
            &target,
            saved.template_digest.clone(),
            INSTALL_ID,
            |remembered| {
                dialogs::review(remembered, plugin_name, &warnings, prepare, |_| async {
                    panic!("a remembered build without warnings needs only the combination chooser")
                })
            },
            &SameInstall,
        )
        .await;
        if !warnings.is_empty() {
            assert!(result.err().unwrap().contains("native dialog limit"));
            assert_eq!(chosen.get(), None);
        } else if cancel {
            assert!(result.unwrap().is_none());
            assert_eq!(chosen.get(), None);
        } else {
            assert!(result.unwrap().is_some());
            assert_eq!(chosen.get(), Some("large"));
        }
    }
}

#[tokio::test]
async fn remembered_send_with_warnings_can_continue_or_cancel_without_changing_consent() {
    let dir = TestDir::new();
    let store = Store::new(&dir.0);
    let (saved, _) = allow_send_and_build(&store);
    let target = stored_target(false);
    let warnings = [" Layout omitted.\r\nReview before continuing. ".into()];
    let plugin_name = "Crystal Builder Plugin";
    for (assistant, allowed) in [(false, false), (false, true), (true, false), (true, true)] {
        let state = State::default();
        let proof = submission(&state, assistant);
        let entry = store.get(PLUGIN, APP_ID, None).unwrap().unwrap();
        let shown = Cell::new(false);
        let show = |prompt: dialogs::NativePrompt| {
            assert_eq!(prompt.title, "App handoff format warnings");
            assert_eq!(prompt.allow, "Continue");
            assert!(!prompt.remember);
            assert_eq!(
                prompt.details,
                "Plugin (Crystal Builder Plugin) warnings\nLayout omitted. Review before continuing."
            );
            async {
                let _dialog = state.begin_confirmation(PLUGIN, &proof)?;
                shown.set(true);
                Ok(NativeAnswer {
                    allowed,
                    remember: false,
                })
            }
        };
        let grant = resolve_consent(
            &store,
            &proof,
            entry,
            &target,
            saved.template_digest.clone(),
            INSTALL_ID,
            |remembered| {
                let prepare = async {
                    Ok(Some(dialogs::NativePrompt::send(
                        &target.name,
                        plugin_name,
                        &warnings,
                    )))
                };
                dialogs::review(remembered, plugin_name, &warnings, prepare, show)
            },
            &SameInstall,
        )
        .await
        .unwrap();
        assert!(shown.get());
        assert_eq!(grant.is_some(), allowed);
        if let Some(grant) = grant {
            assert!(store
                .with_authorization(&grant, |_| proof.launch(|| ()))
                .unwrap()
                .unwrap()
                .is_ok());
        }
        assert!(store
            .get(PLUGIN, APP_ID, None)
            .unwrap()
            .unwrap()
            .row
            .same_grant(&saved));
    }
}

#[tokio::test]
async fn matching_assistant_and_menu_runs_reuse_the_checked_decision_until_revoked() {
    for (build, allowed) in [(true, true), (false, true), (true, false), (false, false)] {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let app_id = store.pick(PLUGIN, stored_target(false), |_| None).unwrap();
        let target = stored_target(build);
        let operation = build.then_some("mofBuild");
        let get = || store.get(PLUGIN, &app_id, operation).unwrap().unwrap();
        let state = State::default();
        let proof = submission(&state, true);
        let result = resolve_consent(
            &store,
            &proof,
            get(),
            &target,
            "digest".into(),
            INSTALL_ID,
            |remembered| {
                assert!(!remembered);
                async {
                    let _dialog = state.begin_confirmation(PLUGIN, &proof)?;
                    Ok(NativeAnswer {
                        allowed,
                        remember: true,
                    })
                }
            },
            &SameInstall,
        )
        .await
        .unwrap();
        assert_eq!(result.is_some(), allowed);

        let listing = store.list().unwrap();
        let [ListedConsent::Operation(saved)] = listing.as_slice() else {
            panic!("the checked decision was not listed");
        };
        let summary = json!(super::super::endpoint::ConsentSummary::new(
            saved.clone(),
            Some(INSTALL_ID)
        ));
        assert_eq!(
            summary["status"],
            if allowed { "allowed" } else { "refused" }
        );
        assert_eq!(summary["pipeline"], json!(operation));
        for assistant in [true, false] {
            let state = State::default();
            let proof = submission(&state, assistant);
            let result = resolve_consent(
                &store,
                &proof,
                get(),
                &target,
                "digest".into(),
                INSTALL_ID,
                |remembered| async move {
                    assert!(remembered && allowed);
                    Ok(NativeAnswer {
                        allowed: true,
                        remember: false,
                    })
                },
                &SameInstall,
            )
            .await;
            if allowed {
                let grant = result.unwrap().unwrap();
                assert!(store
                    .with_authorization(&grant, |_| proof.launch(|| ()))
                    .unwrap()
                    .unwrap()
                    .is_ok());
            } else {
                assert!(result.err().unwrap().contains("App handoff consents"));
                assert!(store
                    .with_grant(saved, |_| panic!("a remembered refusal authorized launch"))
                    .unwrap()
                    .is_none());
                if assistant {
                    assert!(proof
                        .launch(|| panic!("a remembered assistant refusal launched"))
                        .is_err());
                }
            }
        }

        store.revoke(PLUGIN, &saved.consent_id()).unwrap();
        let state = State::default();
        let proof = submission(&state, true);
        let prompted = Cell::new(false);
        let result = resolve_consent(
            &store,
            &proof,
            get(),
            &target,
            "digest".into(),
            INSTALL_ID,
            |remembered| {
                assert!(!remembered);
                async {
                    prompted.set(true);
                    Ok(NativeAnswer::default())
                }
            },
            &SameInstall,
        )
        .await
        .unwrap();
        assert!(prompted.get());
        assert!(result.is_none());
    }
}

#[tokio::test]
async fn changed_identity_pipeline_and_legacy_automatic_approval_all_ask_again() {
    let dir = TestDir::new();
    let store = Store::new(&dir.0);
    let (send, build) = allow_send_and_build(&store);
    let operation = build.pipeline.as_deref();
    let mut changed_main = stored_target(false);
    changed_main.identity.main =
        serde_json::from_value(json!({"path": "test-app", "sha256": "d".repeat(64)})).unwrap();
    let changed_id = store.pick(PLUGIN, changed_main, |_| None).unwrap();
    assert_ne!(APP_ID, changed_id);
    let mut replacement = stored_target(true);
    replacement.identity.main =
        serde_json::from_value(json!({"path": "test-app", "sha256": "d".repeat(64)})).unwrap();

    let legacy_id = "fedcba9876543210fedcba9876543210";
    let mut legacy = json!(send);
    legacy["appId"] = json!(legacy_id);
    legacy["consentTextVersion"] = json!(1);
    store
        .insert(serde_json::from_value(legacy).unwrap())
        .unwrap();

    for (app_id, operation, target, digest) in [
        (
            changed_id.as_str(),
            operation,
            replacement,
            build.template_digest.as_str(),
        ),
        (
            APP_ID,
            Some("differentBuild"),
            stored_target(true),
            build.template_digest.as_str(),
        ),
        (APP_ID, operation, stored_target(true), "changed-digest"),
        (
            legacy_id,
            None,
            stored_target(false),
            send.template_digest.as_str(),
        ),
    ] {
        let state = State::default();
        let proof = submission(&state, true);
        let entry = store.get(PLUGIN, app_id, operation).unwrap().unwrap();
        let prompted = Cell::new(false);
        let result = resolve_consent(
            &store,
            &proof,
            entry,
            &target,
            digest.into(),
            INSTALL_ID,
            |remembered| {
                assert!(!remembered);
                async {
                    prompted.set(true);
                    Ok(NativeAnswer::default())
                }
            },
            &SameInstall,
        )
        .await
        .unwrap();
        assert!(prompted.get());
        assert!(result.is_none());
    }
}
