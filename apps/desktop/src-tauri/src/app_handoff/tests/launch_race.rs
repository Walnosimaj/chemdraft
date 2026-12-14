//! Deterministic races between a launch and the end of the menu click that allows it.
//!
//! Each race pauses a launch inside the launch boundary, after the click was found live and before
//! the process starts or the file opens, then ends the click on another thread. Ending it must
//! wait for the paused launch, and no launch may start after the end has returned. A test hook in
//! `arming` reports when the ending thread waits at a lock, so no race depends on sleeping.
//!
//! The other side of the boundary: ending a click while a launched process runs, or while a child
//! whose start failed is still being cleaned up, returns at once, and nothing launches after it.
//!
//! Quitting differs from every other end in one way, as in the app: `State::shutdown` first sets
//! the quit flag that the stand-in host reads (`StubHost::quit_flag`), and the process start and
//! the runner read it too, so a paused launch starts no process and a running one is ended.
//! Closing or reloading the document window leaves a running process to finish.

use super::super::{
    arming::{lock_wait, test_clock, Arm},
    runner::{self, reaped, resuming, Child, ExitPoll},
};
use super::*;
use std::{
    io::{self, BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    panic::AssertUnwindSafe,
    process::ExitStatus,
    sync::{atomic::AtomicBool, mpsc, Arc, Mutex},
    thread,
};

/// Fails a race that never reaches the expected point instead of hanging. Nothing waits for it to
/// pass: every race step is driven by a channel.
const GUARD: Duration = Duration::from_secs(30);
const OTHER_COMMAND: &str = "plugin.crystalBuilder.other";
const CONSENT: &str = "build-consent";

#[derive(Clone, Copy, Debug, PartialEq)]
enum Event {
    /// The paused launch went on to start its process or open its file.
    Launched,
    /// The call that ended the click returned.
    Ended,
}

enum Seen {
    Waiting,
    Returned,
}

/// The launching thread's side of one race.
struct Pause {
    events: Arc<Mutex<Vec<Event>>>,
    reached: mpsc::Sender<()>,
    resume: mpsc::Receiver<()>,
    ended: mpsc::Receiver<()>,
    paused: Cell<bool>,
}

impl Pause {
    /// The paused point inside the launch boundary: the click was found live, and the process or
    /// open has not started.
    fn inside(&self) {
        assert!(!self.paused.replace(true), "a race pauses one launch");
        let _ = self.reached.send(());
        // An error here means the test thread failed. Go on, so every thread ends.
        let _ = self.resume.recv();
        self.events.lock().unwrap().push(Event::Launched);
    }

    /// Any point outside the launch boundary. Once the launch has paused, this waits for the end
    /// to return, so whatever the launch does next sees the click ended.
    fn outside(&self) {
        if self.paused.get() {
            let _ = self.ended.recv();
        }
    }
}

struct Race<R> {
    result: R,
    events: Vec<Event>,
    /// The end waited at a lock while the launch was paused inside the boundary.
    waited: bool,
}

/// Runs `launch` on one thread until it pauses inside the boundary, then `end` on another. If the
/// end waits at a lock, the launch is let go and must finish before the end returns. If the end
/// returns, the launch is let go after it.
fn race<R: Send>(launch: impl FnOnce(&Pause) -> R + Send, end: impl FnOnce() + Send) -> Race<R> {
    let events = Arc::new(Mutex::new(Vec::new()));
    let (reached_tx, reached) = mpsc::channel();
    let (resume_tx, resume) = mpsc::channel::<()>();
    let (ended_tx, ended) = mpsc::channel();
    let pause = Pause {
        events: events.clone(),
        reached: reached_tx,
        resume,
        ended,
        paused: Cell::new(false),
    };
    let ender_events = events.clone();
    let (result, waited) = thread::scope(move |scope| {
        let launcher = scope.spawn(move || launch(&pause));
        reached
            .recv_timeout(GUARD)
            .expect("the launch reached the launch boundary");
        let (seen_tx, seen) = mpsc::channel();
        let ender = scope.spawn(move || {
            let waiting = seen_tx.clone();
            lock_wait::on_wait(move || {
                let _ = waiting.send(Seen::Waiting);
            });
            end();
            ender_events.lock().unwrap().push(Event::Ended);
            let _ = ended_tx.send(());
            let _ = seen_tx.send(Seen::Returned);
        });
        let waited = match seen
            .recv_timeout(GUARD)
            .expect("ending the click neither returned nor waited at a lock")
        {
            Seen::Waiting => true,
            Seen::Returned => false,
        };
        // Dropping the sender lets the paused launch go on.
        drop(resume_tx);
        let result = launcher.join().unwrap();
        ender.join().unwrap();
        (result, waited)
    });
    let events = events.lock().unwrap().clone();
    Race {
        result,
        events,
        waited,
    }
}

/// The ways a click ends that a launch can race. Revoking a consent is separate: it ends only a
/// click whose consent box is still pending.
#[derive(Clone, Copy, Debug, PartialEq)]
enum End {
    /// The document window closed or reloaded.
    WindowClosed,
    Quit,
    /// The same menu command, clicked again.
    Rearmed,
    OtherCommandArmed,
    /// The plugin's consents cleared, also how uninstalling the plugin ends its clicks.
    PluginCleared,
    /// The plugin's command finished.
    Finished,
    /// A host-started click (a rebuild) released.
    Released,
}

const ENDS: [End; 7] = [
    End::WindowClosed,
    End::Quit,
    End::Rearmed,
    End::OtherCommandArmed,
    End::PluginCleared,
    End::Finished,
    End::Released,
];

impl End {
    fn run(self, state: &Endpoint, arm: &Arm, proof: &Submission) {
        match self {
            Self::WindowClosed => state.discard_menu_invocations(false),
            Self::Quit => state.shutdown(),
            Self::Rearmed => {
                state.arms.arm(PLUGIN, COMMAND, Instant::now()).unwrap();
            }
            Self::OtherCommandArmed => {
                state
                    .arms
                    .arm(PLUGIN, OTHER_COMMAND, Instant::now())
                    .unwrap();
            }
            Self::PluginCleared => state.arms.disarm(PLUGIN),
            Self::Finished => state.arms.finish(&arm.invocation(PLUGIN)),
            Self::Released => state.arms.release(PLUGIN, proof),
        }
    }
}

/// A click whose consent and confirmation boxes were shown: approved for `build`, or with `None`
/// a file send. The click's arm comes with it.
fn shown_click(state: &Endpoint, build: Option<&ApprovedBuild>) -> (Arc<Arm>, Submission) {
    let now = Instant::now();
    let arm = state.arms.arm(PLUGIN, COMMAND, now).unwrap();
    state.arms.begin(&arm.invocation(PLUGIN), now).unwrap();
    let proof = arm.submit(now).unwrap();
    proof.bind_consent(CONSENT.into()).unwrap();
    proof.show_box().unwrap();
    if let Some(build) = build {
        proof.bind_build(build).unwrap();
    }
    (arm, proof)
}

struct Run {
    ended: Ended,
    spawned: Vec<String>,
    opened: usize,
    events: Vec<Event>,
    waited: bool,
}

/// Runs `job` for `proof`, pausing it at `at` while `end` runs on another thread. The host reads
/// `stopped`, the quit flag of the endpoint the click belongs to.
fn run_paused(
    job: BuildJob,
    proof: &Submission,
    stopped: &AtomicBool,
    at: Moment,
    end: impl FnOnce() + Send,
) -> Run {
    let dir = TestDir::new();
    let race = race(
        |pause| {
            let host = StubHost::new(&dir.0, |now| match now {
                now if now == at => pause.inside(),
                Moment::Check(_) => pause.outside(),
                _ => {}
            })
            .quit_flag(stopped);
            let ended = ended(job.run(&host, proof));
            (ended, host.spawned.take(), host.opened.take().len())
        },
        end,
    );
    let (ended, spawned, opened) = race.result;
    Run {
        ended,
        spawned,
        opened,
        events: race.events,
        waited: race.waited,
    }
}

/// What the process start reports when the quit flag is already set.
const NOT_STARTED: &str = "The companion pipeline ended before its next step.";

/// The launch paused at process `launched` went on before the end returned, the end waited for it,
/// and nothing launched after: the build stopped with `launched` processes and no open. Quitting
/// set the quit flag before it waited, so there the paused process itself never started, and its
/// attempt counts only if it had started earlier (`quit_attempts`).
fn assert_stopped_after_the_paused_launch(
    run: &Run,
    end: End,
    attempts: Option<usize>,
    quit_attempts: Option<usize>,
    launched: usize,
    case: &str,
) {
    assert_eq!(run.events, [Event::Launched, Event::Ended], "{case}");
    assert!(run.waited, "{case}: ending the click did not wait");
    if end == End::Quit {
        assert_eq!(
            run.ended,
            Ended::Failed(RunCode::Timeout, NOT_STARTED.into(), quit_attempts),
            "{case}"
        );
        assert_eq!(run.spawned.len(), launched - 1, "{case}");
    } else {
        assert_eq!(run.ended, stopped_after(attempts), "{case}");
        assert_eq!(run.spawned.len(), launched, "{case}");
    }
    assert_eq!(run.opened, 0, "{case}");
}

#[test]
fn ending_a_click_waits_for_a_first_launch_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    for end in ENDS {
        let state = Endpoint::default();
        let approved = build("small");
        let (arm, proof) = shown_click(&state, Some(&approved));
        let run = run_paused(
            stub_job(approved),
            &proof,
            &state.stopped,
            Moment::Launching(1),
            || end.run(&state, &arm, &proof),
        );
        assert_stopped_after_the_paused_launch(&run, end, None, None, 1, &format!("{end:?}"));
        assert_eq!(run.spawned, STEPS[..run.spawned.len()], "{end:?}");
    }
}

#[test]
fn ending_a_click_waits_for_a_later_step_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    for end in ENDS {
        let state = Endpoint::default();
        let approved = build("small");
        let (arm, proof) = shown_click(&state, Some(&approved));
        let run = run_paused(
            stub_job(approved),
            &proof,
            &state.stopped,
            Moment::Launching(2),
            || end.run(&state, &arm, &proof),
        );
        assert_stopped_after_the_paused_launch(&run, end, None, None, 2, &format!("{end:?}"));
        assert_eq!(run.spawned, STEPS[..run.spawned.len()], "{end:?}");
    }
}

#[test]
fn ending_a_click_waits_for_a_later_attempt_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    for end in ENDS {
        let state = Endpoint::default();
        // Three poor attempts: process 4 is the first step of the second attempt.
        let approved = retry_build("small", &[2.0, 3.0]);
        let (arm, proof) = shown_click(&state, Some(&approved));
        let run = run_paused(
            stub_job(approved),
            &proof,
            &state.stopped,
            Moment::Launching(4),
            || end.run(&state, &arm, &proof),
        );
        // Quitting, the second attempt never starts, so only the first counts.
        let case = format!("{end:?}");
        assert_stopped_after_the_paused_launch(&run, end, Some(2), Some(1), 4, &case);
    }
}

#[test]
fn ending_a_rebuild_waits_for_its_launch_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    // The rebuild's own click never leaves Rust, so no finish message can end it.
    for end in ENDS.into_iter().filter(|end| *end != End::Finished) {
        for launch in [1, 2] {
            let state = Endpoint::default();
            // Every end below leaves this arm unused: only `Finished` reads it.
            let (arm, first) = shown_click(&state, Some(&build("small")));
            first.launch_build(&build("small"), || ()).unwrap();
            let rebuild = state
                .arms
                .arm_rebuild(PLUGIN, COMMAND, Instant::now(), &first)
                .unwrap();
            drop(first);
            let mut approved = build("small");
            approved.combination = "large".into();
            rebuild.bind_build(&approved).unwrap();
            let run = run_paused(
                stub_job(approved),
                &rebuild,
                &state.stopped,
                Moment::Launching(launch),
                || end.run(&state, &arm, &rebuild),
            );
            let case = format!("{end:?} at launch {launch}");
            assert_stopped_after_the_paused_launch(&run, end, None, None, launch, &case);
        }
    }
}

#[test]
fn ending_a_click_waits_for_the_output_open_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    for end in ENDS {
        for approved in [build("small"), retry_build("small", &[2.0, 3.0])] {
            let attempts = approved.retry.as_ref().map(|_| 3);
            let state = Endpoint::default();
            let (arm, proof) = shown_click(&state, Some(&approved));
            // Opening is not gated by the quit flag: the open that went on is the one it waited for.
            let run = run_paused(
                stub_job(approved),
                &proof,
                &state.stopped,
                Moment::Opening,
                || end.run(&state, &arm, &proof),
            );
            assert_eq!(run.events, [Event::Launched, Event::Ended], "{end:?}");
            assert!(run.waited, "{end:?}: ending the click did not wait");
            assert_eq!(
                run.ended,
                Ended::Done {
                    opened: true,
                    attempts
                },
                "{end:?}"
            );
            assert_eq!(run.opened, 1, "{end:?}");
            assert!(proof.assert_used().is_err(), "{end:?}");
        }
    }
}

#[test]
fn ending_a_click_waits_for_a_file_send_already_inside_the_boundary() {
    for end in ENDS {
        let state = Endpoint::default();
        let (arm, proof) = shown_click(&state, None);
        let race = race(
            |pause| proof.launch(|| pause.inside()),
            || end.run(&state, &arm, &proof),
        );
        assert_eq!(race.result, Ok(()), "{end:?}");
        assert_eq!(race.events, [Event::Launched, Event::Ended], "{end:?}");
        assert!(race.waited, "{end:?}: ending the click did not wait");
        assert!(proof.assert_used().is_err(), "{end:?}");
    }
}

#[test]
fn a_catalog_commit_waits_for_a_launch_that_verified_the_install() {
    let expected = installed_revision().unwrap();
    let dir = TestDir::new();
    let staged = dir.0.join("installed-plugins.json.tmp");
    let current = dir.0.join("installed-plugins.json");
    fs::write(&staged, b"new").unwrap();
    fs::write(&current, b"old").unwrap();
    let result = race(
        |pause| {
            expected.launch(installed_revision, || {
                pause.inside();
                fs::read(&current).unwrap()
            })
        },
        || catalog::commit(|| fs::rename(&staged, &current)).unwrap(),
    );
    assert_eq!(result.result.unwrap(), b"old");
    assert!(result.waited);
    assert_eq!(result.events, [Event::Launched, Event::Ended]);
    assert_eq!(fs::read(current).unwrap(), b"new");
}

/// An assistant file send enters the launch boundary while its click is live, then waits for the
/// install gate, which a catalog commit holds; the click's deadline passes during that wait (the
/// launching thread's clock is moved past it there, `test_clock`). Once the gate is free and the
/// catalog reread, the click has expired: nothing opens.
#[test]
fn an_assistant_file_send_that_expires_waiting_for_the_install_gate_opens_nothing() {
    let state = State::default();
    let now = Instant::now();
    // The click's clock stands still until the install gate hook moves it past the deadline.
    let clock = test_clock::freeze(now);
    let invocation = state
        .arm_assistant(
            PLUGIN,
            "request-one",
            "send_file-invocation-one",
            now,
            Duration::from_secs(60),
            installed_revision,
        )
        .unwrap();
    let arm = state.for_call(&invocation, now, true).unwrap();
    let proof = arm.submit(now).unwrap();
    proof.record_consent(true).unwrap();
    let deadline = arm.deadline();
    let expected = installed_revision().unwrap();
    let (held, gate_held) = mpsc::channel();
    let (release, released) = mpsc::channel::<()>();
    let opened = AtomicBool::new(false);
    let waited = Arc::new(AtomicBool::new(false));
    let result = thread::scope(|scope| {
        let holder = scope.spawn(move || {
            catalog::commit(|| {
                held.send(()).unwrap();
                let _ = released.recv_timeout(GUARD);
            })
        });
        gate_held.recv_timeout(GUARD).unwrap();
        {
            let waited = waited.clone();
            // Runs on this thread when the send has to wait for the install gate: the click's
            // deadline passes while the gate is held, then the commit finishes.
            lock_wait::on_wait(move || {
                waited.store(true, Ordering::SeqCst);
                test_clock::pass(deadline);
                let _ = release.send(());
            });
        }
        assert!(
            test_clock::now() < deadline,
            "the click expired before the send"
        );
        let result = proof.launch_file(&expected, installed_revision, || {
            opened.store(true, Ordering::SeqCst);
        });
        lock_wait::on_wait(|| {});
        join_within(holder, "the catalog commit");
        result
    });
    assert!(
        waited.load(Ordering::SeqCst),
        "the send never waited for the install gate"
    );
    assert!(test_clock::now() > deadline);
    drop(clock);
    assert_eq!(
        result,
        Err("Start app handoff from the plugin's native menu.".into())
    );
    assert!(
        !opened.load(Ordering::SeqCst),
        "an expired click opened its file"
    );
}

/// An assistant click whose deadline has passed in real time but not on its frozen clock. Every
/// deadline check of the click must read that one clock, or a test's pause expires it early.
fn click_expired_in_real_time(state: &State) -> (Submission, test_clock::Frozen) {
    let created = Instant::now()
        .checked_sub(Duration::from_secs(10))
        .expect("the monotonic clock has run for ten seconds");
    let clock = test_clock::freeze(created);
    let invocation = state
        .arm_assistant(
            PLUGIN,
            "request-one",
            "send_file-invocation-one",
            created,
            Duration::from_secs(5),
            installed_revision,
        )
        .unwrap();
    let arm = state.for_call(&invocation, created, true).unwrap();
    assert!(Instant::now() >= arm.deadline());
    assert!(test_clock::now() < arm.deadline());
    let proof = arm.submit(created).unwrap();
    (proof, clock)
}

#[test]
fn launch_eligibility_reads_the_click_clock() {
    let state = State::default();
    let (proof, _clock) = click_expired_in_real_time(&state);
    proof.record_consent(true).unwrap();
    assert_eq!(proof.launch(|| "launched"), Ok("launched"));
}

#[test]
fn presentation_reads_the_click_clock() {
    let state = State::default();
    let (proof, _clock) = click_expired_in_real_time(&state);
    assert_eq!(proof.show_box(), Ok(()));
}

#[test]
fn spending_or_voiding_an_arm_while_the_picker_waits_discards_its_choice() {
    for void in [false, true] {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let (send, _) = allow_send_and_build(&store);
        let path = dir.0.join("app-handoff").join("consents.json");
        let before = fs::read(&path).unwrap();
        let state = Endpoint::default();
        let (arm, proof) = shown_click(&state, None);
        thread::scope(|threads| {
            let (start, ready) = mpsc::channel();
            let (waiting, queued) = mpsc::channel();
            let picker = threads.spawn(|| {
                let ready = ready;
                ready.recv_timeout(GUARD).unwrap();
                lock_wait::on_wait(move || {
                    let _ = waiting.send(());
                });
                state.arms.save_picker_choice(PLUGIN, &arm, || {
                    let mut chosen = stored_target(false);
                    chosen.path = dir.0.join("Different app");
                    arm.pick(&store, PLUGIN, chosen, |_| None)
                        .unwrap()
                        .ok_or_else(|| "picker ended".into())
                })
            });
            store
                .with_grant(&send, |current| {
                    start.send(()).unwrap();
                    queued.recv_timeout(GUARD).unwrap();
                    if void {
                        assert_eq!(arm.submit(Instant::now()).err().unwrap(), RACE);
                        assert!(proof.launch(|| panic!("void arm launched")).is_err());
                    } else {
                        assert_eq!(
                            proof.launch(|| current.app_path.clone()).unwrap(),
                            send.app_path
                        );
                    }
                })
                .unwrap()
                .unwrap();
            assert!(picker.join().unwrap().is_err());
        });
        assert_eq!(fs::read(path).unwrap(), before);
    }
}

#[test]
fn a_click_ended_before_the_boundary_launches_nothing() {
    for end in ENDS {
        let state = Endpoint::default();
        let approved = build("small");
        let (arm, proof) = shown_click(&state, Some(&approved));
        end.run(&state, &arm, &proof);
        assert!(proof
            .launch_build(&approved, || panic!("{end:?}: first launch"))
            .is_err());
        let state = Endpoint::default();
        let (arm, proof) = shown_click(&state, Some(&approved));
        proof.launch_build(&approved, || ()).unwrap();
        end.run(&state, &arm, &proof);
        assert!(proof
            .relaunch_build(&approved, || panic!("{end:?}: later launch"))
            .is_err());
    }
}

/// Revoking the click's consent while its consent box is pending ends the click. It takes the
/// stage lock, which a first launch holds, so it waits for a first launch already inside the
/// boundary; that launch spends the click, and from then on the consent store refuses launches
/// (next test).
#[test]
fn revoking_consent_waits_for_a_first_launch_already_inside_the_boundary() {
    let _guard = companion_test_guard();
    rust_stub();
    let state = Endpoint::default();
    let (_, proof) = shown_click(&state, None);
    let race = race(
        |pause| proof.launch(|| pause.inside()),
        || state.arms.disarm_consent(PLUGIN, CONSENT),
    );
    assert_eq!(race.result, Ok(()));
    assert_eq!(race.events, [Event::Launched, Event::Ended]);
    assert!(race.waited, "revoking did not wait");

    let approved = build("small");
    let (_, proof) = shown_click(&state, Some(&approved));
    let run = run_paused(
        stub_job(approved),
        &proof,
        &state.stopped,
        Moment::Launching(1),
        || state.arms.disarm_consent(PLUGIN, CONSENT),
    );
    assert_eq!(run.events, [Event::Launched, Event::Ended]);
    assert!(run.waited, "revoking did not wait");
    // The stand-in host has no consent store; in the app, `authorized` refuses the next step.
    assert_eq!(run.spawned, STEPS);
}

/// Every launch runs while the consent store's lock is held and the grant is found. Revoking the
/// consent or clearing the plugin (also done by uninstalling it) takes the same lock, so it waits
/// for a launch already holding the grant, and no launch finds the grant after it returns.
#[test]
fn revoking_or_clearing_consent_waits_for_a_launch_holding_the_grant() {
    for clear in [false, true] {
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let (_, grant) = allow_send_and_build(&store);
        let race = race(
            |pause| store.with_grant(&grant, |_| pause.inside()).unwrap(),
            || {
                if clear {
                    store.clear(PLUGIN).unwrap();
                } else {
                    store.revoke(PLUGIN, &grant.consent_id()).unwrap();
                }
            },
        );
        assert_eq!(race.result, Some(()), "clear {clear}");
        assert_eq!(
            race.events,
            [Event::Launched, Event::Ended],
            "clear {clear}"
        );
        assert!(
            race.waited,
            "clear {clear}: the consent change did not wait"
        );
        assert!(store
            .with_grant(&grant, |_| panic!("the grant is gone"))
            .unwrap()
            .is_none());
    }
}

/// A way to end a click or its consent while a launch has happened: one of `ENDS`, or a consent
/// change.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Invalidation {
    Click(End),
    /// Revoking the build consent in the consent store.
    Revoke,
    /// Clearing the plugin's consents in the store, also done by uninstalling it.
    ClearConsent,
    /// Revoking the consent whose box the click had pending.
    RevokePending,
}

const INVALIDATIONS: [Invalidation; 10] = [
    Invalidation::Click(End::WindowClosed),
    Invalidation::Click(End::Quit),
    Invalidation::Click(End::Rearmed),
    Invalidation::Click(End::OtherCommandArmed),
    Invalidation::Click(End::PluginCleared),
    Invalidation::Click(End::Finished),
    Invalidation::Click(End::Released),
    Invalidation::Revoke,
    Invalidation::ClearConsent,
    Invalidation::RevokePending,
];

impl Invalidation {
    fn run(self, state: &Endpoint, arm: &Arm, proof: &Submission, store: &Store, grant: &Row) {
        match self {
            Self::Click(end) => end.run(state, arm, proof),
            Self::Revoke => {
                store.revoke(PLUGIN, &grant.consent_id()).unwrap();
            }
            Self::ClearConsent => store.clear(PLUGIN).unwrap(),
            Self::RevokePending => state.arms.disarm_consent(PLUGIN, CONSENT),
        }
    }
}

/// On Windows a companion is created suspended, attached to a job and resumed, all in the launch
/// gate under the consent store lock and the stage lock. When attaching or resuming fails, the
/// child is killed there but reaped outside every lock: here its reaping stalls until the test
/// lets it go, and every way of ending the click or its consent returns meanwhile. The launch
/// reports the setup's own error, and the child ends killed.
#[test]
fn a_child_whose_start_failed_is_reaped_outside_the_launch_gate_and_every_lock() {
    let _guard = companion_test_guard();
    rust_stub();
    for invalidation in INVALIDATIONS {
        let case = format!("{invalidation:?}");
        let dir = TestDir::new();
        let store = Store::new(&dir.0);
        let (_, grant) = allow_send_and_build(&store);
        let state = Endpoint::default();
        let approved = build("small");
        let (arm, proof) = shown_click(&state, Some(&approved));
        let (reaping_tx, reaping) = mpsc::channel();
        let (release_tx, release) = mpsc::channel::<()>();
        let (reaped_tx, reaped) = mpsc::channel();
        let mut stalled = false;
        // Stands in for a termination that does not finish until the test allows it.
        let poll: ExitPoll = Box::new(move |child: &mut Child| {
            if !std::mem::replace(&mut stalled, true) {
                let _ = reaping_tx.send(());
                let _ = release.recv();
            }
            let status = child.try_wait();
            if let Ok(Some(status)) = &status {
                let _ = reaped_tx.send(*status);
            }
            status
        });
        let (returned, pending, launched) = thread::scope(|scope| {
            let launcher = scope.spawn(|| {
                store
                    .with_grant(&grant, |_| {
                        proof.launch_build(&approved, || {
                            ChildProcess::start_isolated(
                                rust_stub(),
                                &["linger".into()],
                                &dir.0,
                                |_| Err::<(), _>(io::Error::other("job attach failed")),
                                &|| true,
                                poll,
                            )
                        })
                    })
                    .unwrap()
            });
            reaping
                .recv_timeout(GUARD)
                .unwrap_or_else(|_| panic!("{case}: the failed child's reaping did not begin"));
            let (ended_tx, ended) = mpsc::channel();
            let (state, arm, proof, store, grant) = (&state, &arm, &proof, &store, &grant);
            let ender = scope.spawn(move || {
                invalidation.run(state, arm, proof, store, grant);
                let _ = ended_tx.send(());
            });
            let returned = ended.recv_timeout(GUARD).is_ok();
            // The child is not reaped yet: its reaping waits for `release`.
            let pending = reaped.try_recv().is_err();
            drop(release_tx);
            let launched = launcher.join().unwrap();
            ender.join().unwrap();
            (returned, pending, launched)
        });
        assert!(
            returned,
            "{case}: ending the click waited for the failed child's cleanup"
        );
        assert!(pending, "{case}: the failed child was reaped too early");
        let error = launched
            .unwrap_or_else(|| panic!("{case}: no grant"))
            .unwrap_or_else(|error| panic!("{case}: refused: {error}"))
            .err()
            .unwrap_or_else(|| panic!("{case}: the launch succeeded"));
        assert_eq!(error.to_string(), "job attach failed", "{case}");
        let status = reaped
            .recv_timeout(GUARD)
            .unwrap_or_else(|_| panic!("{case}: the failed child was not reaped"));
        assert!(!status.success(), "{case}");
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            assert_eq!(status.signal(), Some(libc::SIGKILL), "{case}");
        }
    }
}

/// Waits, up to `GUARD`, for the reaper to report that it reaped `pid`, and returns its status.
fn wait_reaped(reaped: &mpsc::Receiver<(u32, ExitStatus)>, pid: u32) -> ExitStatus {
    let deadline = Instant::now() + GUARD;
    loop {
        match reaped.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok((reaped, status)) if reaped == pid => return status,
            Ok(_) => {}
            Err(_) => panic!("process {pid} was not reaped"),
        }
    }
}

fn assert_killed(status: ExitStatus) {
    assert!(!status.success(), "{status:?}");
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        assert_eq!(status.signal(), Some(libc::SIGKILL), "{status:?}");
    }
}

/// A child whose start failed stays with the reaper until it is reaped: a poll that fails, or one
/// that panics, does not end the reaper's hold on it, and the child ends killed.
#[test]
fn a_child_whose_start_failed_is_reaped_even_when_polling_it_fails() {
    let _guard = companion_test_guard();
    let dir = TestDir::new();
    let reaped = reaped::watch();
    for failure in ["error", "panic"] {
        let mut polls = 0;
        let poll: ExitPoll = Box::new(move |child: &mut Child| {
            polls += 1;
            match failure {
                "error" if polls <= 3 => Err(io::Error::other("the poll failed")),
                "panic" if polls == 1 => panic!("the poll panicked"),
                _ => child.try_wait(),
            }
        });
        let (started_tx, started) = mpsc::channel();
        let error = ChildProcess::start_isolated(
            rust_stub(),
            &["linger".into()],
            &dir.0,
            |child| {
                started_tx.send(child.id()).unwrap();
                Err::<(), _>(io::Error::other("setup failed"))
            },
            &|| true,
            poll,
        )
        .err()
        .unwrap_or_else(|| panic!("{failure}: the start succeeded"));
        assert_eq!(error.to_string(), "setup failed", "{failure}");
        assert_killed(wait_reaped(&reaped, started.recv().unwrap()));
    }
}

/// A setup that panics leaves no child behind either: the child is killed and reaped.
#[test]
fn a_child_whose_setup_panicked_is_killed_and_reaped() {
    let _guard = companion_test_guard();
    let dir = TestDir::new();
    let reaped = reaped::watch();
    let stub = rust_stub();
    let (started_tx, started) = mpsc::channel();
    let panicked = std::panic::catch_unwind(AssertUnwindSafe(|| {
        ChildProcess::start_isolated(
            stub,
            &["linger".into()],
            &dir.0,
            |child| -> io::Result<()> {
                started_tx.send(child.id()).unwrap();
                panic!("setup panicked")
            },
            &|| true,
            Box::new(Child::try_wait),
        )
    }));
    assert!(panicked.is_err(), "the setup did not panic");
    let pid = started
        .try_recv()
        .expect("the setup ran without a started child");
    assert_killed(wait_reaped(&reaped, pid));
}

/// A quit set after a start's setup has passed, right before its suspended child would be resumed,
/// keeps the child from running: the start fails as ended, and the child is killed and reaped.
#[test]
fn a_quit_set_just_before_the_resume_keeps_the_child_from_running() {
    let _guard = companion_test_guard();
    let dir = TestDir::new();
    let stub = rust_stub();
    let reaped = reaped::watch();
    let quitting = Arc::new(AtomicBool::new(false));
    resuming::on_resume({
        let quitting = quitting.clone();
        move || runner::set_quit(&quitting)
    });
    // A child created suspended would mark its folder once resumed; elsewhere it already runs.
    let command = if cfg!(any(target_os = "macos", windows)) {
        "mark"
    } else {
        "linger"
    };
    let (started_tx, started) = mpsc::channel();
    let result = ChildProcess::start_isolated(
        stub,
        &[command.into()],
        &dir.0,
        |child| {
            started_tx.send(child.id()).unwrap();
            Ok(())
        },
        &|| !quitting.load(Ordering::Acquire),
        Box::new(Child::try_wait),
    );
    resuming::clear();
    let error = result.err().expect("the child was resumed after the quit");
    assert_eq!(error.to_string(), runner::PIPELINE_ENDED);
    let pid = started
        .try_recv()
        .expect("the setup ran without a started child");
    assert_killed(wait_reaped(&reaped, pid));
    assert!(
        !dir.0.join("marked").exists(),
        "the child ran after the quit"
    );
}

struct Held {
    ended: Ended,
    spawned: Vec<String>,
    opened: usize,
    /// The step of the process that was running while the click ended; empty if none was.
    held: String,
}

/// Runs `job` until its `process`th companion process is running, runs `end` while that process
/// still runs, and only after `end` has returned lets the process exit. The process connects to
/// the test once it runs and waits for the test to close the connection, so the order is fixed by
/// the connection alone. With `consent`, every launch also needs the grant in that store; the host
/// reads `stopped`, the quit flag of the endpoint the click belongs to.
///
/// Waiting for the connection and for the step name is bounded by `GUARD`. A runner that ends
/// without connecting (it connects once more as it returns, so only a panic does) fails the test
/// with its own panic or result rather than leaving it blocked.
///
/// `end` runs on a thread of its own, and is given `GUARD` to return. One that waits for the
/// process would otherwise wait forever, since the process only exits once `end` has returned: on
/// the timeout the process is let go, so `end` and the runner can finish, and the test fails
/// saying so. Joining `end` and the runner is bounded too (`join_within`).
fn run_holding(
    job: BuildJob,
    proof: &Submission,
    stopped: &AtomicBool,
    process: usize,
    consent: Option<(&Store, Row)>,
    end: impl FnOnce() + Send,
) -> Held {
    let dir = TestDir::new();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let address = listener.local_addr().unwrap();
    thread::scope(|scope| {
        // Owned here, so a failure below closes it before the scope waits for the runner, and a
        // process still to connect then fails at once instead of waiting.
        let listener = listener;
        let runner = scope.spawn(|| {
            let mut host = StubHost::new(&dir.0, |_| {}).quit_flag(stopped);
            host.hold = Some((process, address));
            host.consent = consent;
            let ended = ended(job.run(&host, proof));
            // If no process held, end the wait below with a connection that names no step.
            let _ = TcpStream::connect(address);
            (ended, host.spawned.take(), host.opened.take().len())
        });
        let deadline = Instant::now() + GUARD;
        let stream = loop {
            // Read before the accept: a runner that had returned by then had queued its connection.
            let finished = runner.is_finished();
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {}
                Err(error) => panic!("accepting the held process failed: {error}"),
            }
            if finished {
                match runner.join() {
                    Ok(outcome) => panic!("the build ended without connecting: {outcome:?}"),
                    Err(panic) => std::panic::resume_unwind(panic),
                }
            }
            assert!(
                Instant::now() < deadline,
                "no companion process connected within {GUARD:?}"
            );
            thread::sleep(Duration::from_millis(5));
        };
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(
                deadline
                    .saturating_duration_since(Instant::now())
                    .max(Duration::from_millis(1)),
            ))
            .unwrap();
        let mut held = String::new();
        BufReader::new(&stream)
            .read_line(&mut held)
            .unwrap_or_else(|error| panic!("the held process did not name its step: {error}"));
        // The process runs, and keeps running until `stream` closes.
        let ending = (!held.is_empty()).then(|| {
            let (returned_tx, returned) = mpsc::channel();
            let ender = scope.spawn(move || {
                end();
                let _ = returned_tx.send(());
            });
            (ender, returned)
        });
        // A panic in `end` also drops the sender; joining it below raises that panic.
        let blocked = ending
            .as_ref()
            .is_some_and(|(_, returned)| returned.recv_timeout(GUARD).is_err());
        // Lets the process exit, on time or after the timeout.
        drop(stream);
        if let Some((ender, _)) = ending {
            join_within(ender, "ending the click, once the held process was let go,");
        }
        let (ended, spawned, opened) = join_within(runner, "the build");
        assert!(
            !blocked,
            "ending the click did not return within {GUARD:?} while a companion process ran: \
             an invalidation must not wait for a process"
        );
        Held {
            ended,
            spawned,
            opened,
            held: held.trim().into(),
        }
    })
}

/// Joins `handle` if its thread finishes within `GUARD`. A scoped thread cannot be left behind,
/// and a panic here would wait for it all the same, so one that does not finish ends the test run
/// with `what` named instead of hanging it.
fn join_within<T>(handle: thread::ScopedJoinHandle<'_, T>, what: &str) -> T {
    let deadline = Instant::now() + GUARD;
    while !handle.is_finished() {
        if Instant::now() >= deadline {
            // Straight to stderr: the test harness's capture of `eprintln!` dies with the abort.
            let _ = writeln!(
                io::stderr(),
                "{what} did not finish within {GUARD:?}: stopping the test run instead of hanging it"
            );
            std::process::abort();
        }
        thread::sleep(Duration::from_millis(5));
    }
    match handle.join() {
        Ok(outcome) => outcome,
        Err(panic) => std::panic::resume_unwind(panic),
    }
}

/// A companion process is running when the click ends or its consent is revoked. The end returns
/// while the process still runs; the process then exits normally, and no later step, attempt or
/// output open launches.
#[test]
fn ending_a_click_while_its_process_runs_returns_and_launches_nothing_after() {
    let _guard = companion_test_guard();
    rust_stub();
    let retry = || retry_build("small", &[2.0, 3.0]);
    // (with retry, held process, its step, attempts when stopped). With retry, process 3 ends the
    // first of three poor attempts, process 4 starts the second, process 9 ends the last. The
    // attempt after process 3 never starts, so it does not count.
    for (retried, process, step, attempts) in [
        (false, 1, STEPS[0], None),
        (false, 2, STEPS[1], None),
        (false, 3, STEPS[2], None),
        (true, 3, STEPS[2], Some(1)),
        (true, 4, STEPS[0], Some(2)),
        (true, 9, STEPS[2], Some(3)),
    ] {
        for invalidation in [
            Invalidation::Click(End::WindowClosed),
            Invalidation::Click(End::Quit),
            Invalidation::Click(End::Rearmed),
            Invalidation::Click(End::OtherCommandArmed),
            Invalidation::Click(End::PluginCleared),
            Invalidation::Click(End::Finished),
            Invalidation::Click(End::Released),
            Invalidation::Revoke,
        ] {
            let case = format!("{invalidation:?} while process {process} runs");
            let dir = TestDir::new();
            let store = Store::new(&dir.0);
            let (_, grant) = allow_send_and_build(&store);
            let state = Endpoint::default();
            let approved = if retried { retry() } else { build("small") };
            let (arm, proof) = shown_click(&state, Some(&approved));
            let consent = (invalidation == Invalidation::Revoke).then(|| (&store, grant.clone()));
            let run = run_holding(
                stub_job(approved),
                &proof,
                &state.stopped,
                process,
                consent,
                || invalidation.run(&state, &arm, &proof, &store, &grant),
            );
            assert_eq!(run.held, step, "{case}");
            let expected = match invalidation {
                // Quitting sets the quit flag, and the runner ends the running process: the
                // build fails as that step's stop, and nothing launches after it.
                Invalidation::Click(End::Quit) => Ended::Failed(
                    RunCode::Timeout,
                    format!(
                        "Companion step \"{}\" exceeded its time limit or was stopped.",
                        pipeline().steps[(process - 1) % STEPS.len()].id
                    ),
                    attempts,
                ),
                Invalidation::Revoke => {
                    Ended::Failed(RunCode::BadParam, CONSENT_GONE.into(), attempts)
                }
                // Every other end, closing the document window among them, leaves the process to
                // exit normally (a stopped one would end the build as above); the next launch
                // is then refused.
                _ => stopped_after(attempts),
            };
            assert_eq!(run.ended, expected, "{case}");
            assert_eq!(run.spawned.len(), process, "{case}");
            assert_eq!(run.opened, 0, "{case}");
        }
    }
    // Held but never ended, the same runs launch everything and open the output.
    for (approved, process, attempts, launched) in
        [(build("small"), 2, None, 3), (retry(), 4, Some(3), 9)]
    {
        let state = Endpoint::default();
        let (_, proof) = shown_click(&state, Some(&approved));
        let run = run_holding(
            stub_job(approved),
            &proof,
            &state.stopped,
            process,
            None,
            || {},
        );
        assert_eq!(
            run.ended,
            Ended::Done {
                opened: true,
                attempts
            }
        );
        assert_eq!(run.spawned.len(), launched);
        assert_eq!(run.opened, 1);
    }
}

/// What a committing quit does to the handoff endpoint, as the app's `QuitHost` does it
/// (`end_handoff_clicks` ends the clicks for the quit). Timers wait until a case fires them; the
/// document always answers and nothing exits.
#[derive(Clone)]
struct QuitHandoffHost {
    state: Arc<Endpoint>,
    timers: Arc<Mutex<Vec<Timer>>>,
}

type Timer = Box<dyn FnOnce() + Send>;

impl QuitHandoffHost {
    fn fire_timers(&self) {
        let timers = std::mem::take(&mut *self.timers.lock().unwrap());
        for timer in timers {
            timer();
        }
    }
}

impl crate::QuitHost for QuitHandoffHost {
    fn ask_document_to_flush(&self) -> bool {
        true
    }

    fn schedule_after(&self, _wait: Duration, task: impl FnOnce() + Send + 'static) {
        self.timers.lock().unwrap().push(Box::new(task));
    }

    fn end_handoff_clicks(&self) {
        self.state.end_for_quit();
    }

    fn exit(&self) {}

    fn force_exit(&self, _waited: Duration, _reason: crate::QuitReason) {}
}

/// A quit committed by one of the app's committing paths, after any save prompt it needs is up.
struct Commit {
    name: &'static str,
    prompted: bool,
    run: fn(&'static crate::QuitFlow, &QuitHandoffHost, Option<u64>),
}

const COMMITS: [Commit; 7] = [
    Commit {
        name: "a menu quit, or the document window closed, with the save prompt off",
        prompted: false,
        run: |flow, host, _| crate::request_quit_with(flow, host, false),
    },
    Commit {
        name: "a macOS Dock, AppleScript or logout termination",
        prompted: false,
        run: |flow, host, _| {
            assert!(crate::request_appkit_quit_with(flow, host));
        },
    },
    Commit {
        name: "the save prompt answered with quit",
        prompted: true,
        run: |flow, host, id| {
            assert!(crate::resume_prompted_quit_with(flow, host, id.unwrap()));
        },
    },
    Commit {
        name: "the save prompt's grace running out",
        prompted: true,
        run: |_, host, _| host.fire_timers(),
    },
    Commit {
        // `quit_now` raises the quit flag only after it ends the clicks.
        name: "a quit decided with no document window to ask",
        prompted: false,
        run: |flow, host, _| crate::quit_now_with(flow, host, crate::QuitReason::NoDocument),
    },
    Commit {
        // `request_document_quit_flush`, after the Windows or Linux session end raised the flag.
        name: "the operating system's session end",
        prompted: false,
        run: |flow, host, _| {
            flow.quitting
                .store(true, std::sync::atomic::Ordering::SeqCst);
            host.state.end_for_quit();
        },
    },
    Commit {
        name: "the exit's shutdown",
        prompted: false,
        run: |_, host, _| host.state.shutdown(),
    },
];

fn quit_flow() -> &'static crate::QuitFlow {
    let quitting: &'static AtomicBool = Box::leak(Box::new(AtomicBool::new(false)));
    Box::leak(Box::new(crate::QuitFlow::new(quitting, GUARD, GUARD)))
}

/// A menu click checks for a committed quit and only then arms. A quit that commits in between,
/// by any of the app's committing paths, must not leave that click live: it can then never be
/// claimed, so nothing it would allow launches during the document flush or after the shutdown.
/// The click pauses after its check found no quit, and the quit commits on another thread.
#[test]
fn a_click_arming_while_a_quit_commits_does_not_survive_it() {
    for commit in COMMITS {
        let case = commit.name;
        let flow = quit_flow();
        let host = QuitHandoffHost {
            state: Arc::new(Endpoint::default()),
            timers: Arc::default(),
        };
        let prompt = commit
            .prompted
            .then(|| crate::request_prompted_quit_with(flow, &host).unwrap());
        let state = host.state.clone();
        let race = race(
            |pause| {
                state.arm_click(PLUGIN, COMMAND, Instant::now(), || {
                    let committed = flow.in_progress();
                    pause.inside();
                    committed
                })
            },
            || (commit.run)(flow, &host, prompt),
        );
        let now = Instant::now();
        let invocation = race
            .result
            .unwrap_or_else(|error| panic!("{case}: {error}"))
            .unwrap_or_else(|| panic!("{case}: the click's check already saw the quit"));
        // An unclaimed click cannot launch anything; claiming it is the only way on.
        assert!(
            state.arms.begin(&invocation, now).is_err(),
            "{case}: a click armed while the quit committed survived it and can still be claimed"
        );
        assert!(
            race.waited,
            "{case}: the quit did not wait for the click being armed"
        );
        assert_eq!(race.events, [Event::Launched, Event::Ended], "{case}");
        // From then on no click arms at all.
        assert!(
            state
                .arm_click(PLUGIN, COMMAND, now, || flow.in_progress())
                .unwrap()
                .is_none(),
            "{case}: a click armed after the quit"
        );
    }
}

/// A save prompt the user cancels commits nothing: clicks arm and can be claimed before, during
/// and after it.
#[test]
fn a_cancelled_quit_leaves_later_clicks_working() {
    let flow = quit_flow();
    let host = QuitHandoffHost {
        state: Arc::new(Endpoint::default()),
        timers: Arc::default(),
    };
    let state = host.state.clone();
    let claim = |case: &str| {
        let now = Instant::now();
        let invocation = state
            .arm_click(PLUGIN, COMMAND, now, || flow.in_progress())
            .unwrap()
            .unwrap_or_else(|| panic!("{case}: the click did not arm"));
        state
            .arms
            .begin(&invocation, now)
            .unwrap_or_else(|error| panic!("{case}: {error}"));
    };
    let id = crate::request_prompted_quit_with(flow, &host).unwrap();
    claim("prompt shown");
    assert_eq!(
        crate::cancel_quit_with(flow, id),
        crate::QuitCancelOutcome::Cancelled
    );
    claim("prompt cancelled");
    // The cancelled prompt's grace finds nothing to decide.
    host.fire_timers();
    assert!(!flow.in_progress());
    claim("after the cancelled prompt's grace");
}

/// An assistant click approved for `approved`, with `timeout` left to live. Remembered consent
/// stands in for the consent box.
fn assistant_build_click(
    state: &State,
    approved: &ApprovedBuild,
    timeout: Duration,
) -> (Arc<Arm>, Submission) {
    let now = Instant::now();
    let invocation = state
        .arm_assistant(
            PLUGIN,
            "request-build",
            "run_build-invocation-one",
            now,
            timeout,
            installed_revision,
        )
        .unwrap();
    let arm = state.for_call(&invocation, now, true).unwrap();
    let proof = arm.submit(now).unwrap();
    proof.record_consent(true).unwrap();
    proof.bind_build(approved).unwrap();
    (arm, proof)
}

/// Runs `job` for an assistant click. At `at`, outside the launch boundary and while the click is
/// still live, a catalog commit takes the install gate. The launch that follows enters the arm's
/// launch gate while the click is live, then waits for the install gate; the click's deadline
/// passes during that wait (the launching thread's clock is moved past it there, `test_clock`), so
/// once it has the gate, the click has expired. The caller freezes the click's clock first, so
/// nothing before `at` expires it. Returns the outcome, the processes
/// started, the files opened, and how many times the host was asked to start a process or open a
/// file once the gate was taken (`Launching` or `Opening` after `at`).
fn run_expiring_at_the_install_gate(
    job: impl FnOnce(&StubHost<'_>) -> Ended,
    deadline: Instant,
    at: Moment,
) -> (Ended, Vec<String>, usize, usize) {
    let dir = TestDir::new();
    let (go_tx, go) = mpsc::channel::<()>();
    let (held_tx, held) = mpsc::channel::<()>();
    let (release, released) = mpsc::channel::<()>();
    let waited = Arc::new(AtomicBool::new(false));
    let asked = Cell::new(0);
    let outcome = thread::scope(|scope| {
        let holder = scope.spawn(move || {
            if go.recv_timeout(GUARD).is_ok() {
                catalog::commit(|| {
                    held_tx.send(()).unwrap();
                    let _ = released.recv_timeout(GUARD);
                });
            }
        });
        let mut take_gate = Some(|| {
            assert!(
                test_clock::now() < deadline,
                "the click expired before {at:?}"
            );
            go_tx.send(()).unwrap();
            held.recv_timeout(GUARD).unwrap();
            let waited = waited.clone();
            // Runs on this thread when the launch has to wait for the install gate.
            lock_wait::on_wait(move || {
                waited.store(true, Ordering::SeqCst);
                test_clock::pass(deadline);
                let _ = release.send(());
            });
        });
        let host = StubHost::new(&dir.0, |now| match now {
            now if now == at => {
                if let Some(take_gate) = take_gate.take() {
                    take_gate();
                }
            }
            Moment::Launching(_) | Moment::Opening if take_gate.is_none() => {
                asked.set(asked.get() + 1);
            }
            _ => {}
        });
        let ended = job(&host);
        lock_wait::on_wait(|| {});
        let outcome = (ended, host.spawned.take(), host.opened.take().len());
        drop(host);
        join_within(holder, "the catalog commit");
        outcome
    });
    assert!(
        waited.load(Ordering::SeqCst),
        "the launch never waited for the install gate"
    );
    assert!(test_clock::now() > deadline);
    let (ended, spawned, opened) = outcome;
    (ended, spawned, opened, asked.get())
}

#[test]
fn an_assistant_build_step_that_expires_waiting_for_the_install_gate_starts_nothing() {
    let _guard = companion_test_guard();
    rust_stub();
    let state = State::default();
    let approved = build("small");
    let _clock = test_clock::freeze(Instant::now());
    let (arm, proof) = assistant_build_click(&state, &approved, Duration::from_secs(60));
    let (ended, spawned, opened, asked) = run_expiring_at_the_install_gate(
        |host| ended(stub_job(approved).run(host, &proof)),
        arm.deadline(),
        Moment::Check(1),
    );
    assert_eq!(asked, 0, "an expired click asked to start a step");
    assert_eq!(
        spawned,
        Vec::<String>::new(),
        "an expired click started a step"
    );
    assert_eq!(opened, 0);
    assert_eq!(ended, stopped_after(None));
}

#[test]
fn an_assistant_candidate_step_that_expires_waiting_for_the_install_gate_starts_nothing() {
    let _guard = companion_test_guard();
    rust_stub();
    let state = State::default();
    let mut approved = build("small");
    approved.open_output = false;
    approved.candidates = vec![super::super::wire::Candidate::default(); 2].into();
    let _clock = test_clock::freeze(Instant::now());
    let (arm, proof) = assistant_build_click(&state, &approved, Duration::from_secs(60));
    let (ended, spawned, opened, asked) = run_expiring_at_the_install_gate(
        |host| {
            ended(stub_job(approved).run_candidates(
                host,
                &proof,
                Instant::now() + Duration::from_secs(60),
            ))
        },
        arm.deadline(),
        Moment::Check(1),
    );
    assert_eq!(asked, 0, "an expired click asked to start a candidate step");
    assert_eq!(
        spawned,
        Vec::<String>::new(),
        "an expired click started a candidate step"
    );
    assert_eq!(opened, 0);
    assert_eq!(ended, stopped_after(None));
}

#[test]
fn an_assistant_output_open_that_expires_waiting_for_the_install_gate_opens_nothing() {
    let _guard = companion_test_guard();
    rust_stub();
    let state = State::default();
    let approved = build("small");
    let _clock = test_clock::freeze(Instant::now());
    let (arm, proof) = assistant_build_click(&state, &approved, Duration::from_secs(60));
    // The three steps' checks come first; the fourth is the open's.
    let (ended, spawned, opened, asked) = run_expiring_at_the_install_gate(
        |host| ended(stub_job(approved).run(host, &proof)),
        arm.deadline(),
        Moment::Check(4),
    );
    assert_eq!(spawned, STEPS);
    assert_eq!(asked, 0, "an expired click asked to open its output");
    assert_eq!(opened, 0, "an expired click opened its output");
    assert_eq!(ended, stopped_after(None));
}

/// On macOS a companion step starts suspended and runs only once its process is confirmed to run
/// the bytes the launch has just hashed (`runner::spawn_verify`), and only while its step is still
/// live. Each test reads the chosen app as a consent does, starts its companion the way a build
/// step does, and can change the companion right after the start's own hash, on the launching
/// thread (`identity::hashing`), or act right before the start verifies its process
/// (`spawn_verify::verifying`). A refused process is shown never to have run by what the start
/// and the reaper report: it was still stopped when its verification began, it was never resumed,
/// and it was reaped killed.
#[cfg(target_os = "macos")]
mod confirmed_start {
    use super::*;
    use crate::app_handoff::{
        identity::hashing,
        runner::spawn_verify::{self, verifying},
    };
    use std::{
        io::{Seek, SeekFrom},
        os::unix::fs::PermissionsExt,
        process::Command,
        ptr,
        rc::Rc,
    };

    const PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>App</string><key>CFBundleIdentifier</key><string>org.test.app</string></dict></plist>"#;

    /// An app bundle whose declared companion is a copy of the stub, signed ad hoc. Returns the
    /// bundle and the companion's canonical path.
    fn app_with_signed_companion(dir: &Path) -> (PathBuf, PathBuf) {
        app_with_companion(dir, |tool| signed_stub(tool, "org.test.companion"))
    }

    /// An app bundle whose declared companion `make` writes. Returns the bundle and the
    /// companion's canonical path.
    fn app_with_companion(dir: &Path, make: impl FnOnce(&Path)) -> (PathBuf, PathBuf) {
        let app = dir.join("Chosen app.app");
        let contents = app.join("Contents");
        fs::create_dir_all(contents.join("MacOS")).unwrap();
        fs::write(contents.join("Info.plist"), PLIST).unwrap();
        fs::write(contents.join("MacOS").join("App"), b"#!/bin/sh\nexit 0\n").unwrap();
        let tool = app.join(pipeline().tool_path(Platform::Mac).unwrap());
        make(&tool);
        (app, tool.canonicalize().unwrap())
    }

    /// Copies the stub to `path` and signs the copy ad hoc as `identifier`.
    fn signed_stub(path: &Path, identifier: &str) {
        signed_stub_with(path, identifier, &[]);
    }

    fn signed_stub_with(path: &Path, identifier: &str, options: &[&str]) {
        fs::copy(rust_stub(), path).unwrap();
        let signed = Command::new("/usr/bin/codesign")
            .args(["-s", "-", "-f", "--identifier", identifier])
            .args(options)
            .arg(path)
            .output()
            .unwrap();
        assert!(
            signed.status.success(),
            "{}",
            String::from_utf8_lossy(&signed.stderr)
        );
    }

    /// What a test start did: its result, and each process it began to verify, with whether that
    /// process was still stopped then.
    struct Started {
        result: Result<ChildProcess, runner::Failure>,
        verified: Vec<(u32, bool)>,
    }

    /// Reads `app` as a consent does, then starts its companion with `args` in `cwd` the way a
    /// build step does, calling `change` right after the start has hashed the companion again.
    fn start(app: &Path, args: &[&str], cwd: &Path, change: impl Fn() + 'static) -> Started {
        start_limited(
            app,
            args,
            cwd,
            change,
            GUARD,
            Arc::new(AtomicBool::new(false)),
            |_, _| {},
        )
    }

    /// `start`, for a step with `time` left from the start on and the stop flag `stopped`.
    /// `before_verifying` runs right before the start verifies each process, given its id and the
    /// step's deadline.
    fn start_limited(
        app: &Path,
        args: &[&str],
        cwd: &Path,
        change: impl Fn() + 'static,
        time: Duration,
        stopped: Arc<AtomicBool>,
        before_verifying: impl Fn(u32, Instant) + 'static,
    ) -> Started {
        let pipeline = pipeline();
        let target = App::read(Platform::Mac, app, Some(&pipeline)).unwrap();
        let args: Vec<OsString> = args.iter().map(OsString::from).collect();
        let verified = Rc::new(RefCell::new(Vec::new()));
        let deadline = Rc::new(Cell::new(Instant::now() + time));
        hashing::on_hash(change);
        verifying::on_verify({
            let (verified, deadline) = (verified.clone(), deadline.clone());
            move |pid| {
                verified
                    .borrow_mut()
                    .push((pid, spawn_verify::stopped(pid)));
                before_verifying(pid, deadline.get());
            }
        });
        let result = target.with_verified_launch(Platform::Mac, Some(&pipeline), |current| {
            let program = current
                .tool_for_spawn()
                .map_err(|error| runner::Failure::new(RunCode::AppChanged, error.message()))?;
            deadline.set(Instant::now() + time);
            ChildProcess::spawn_before(program, &args, cwd, deadline.get(), &*stopped)
        });
        hashing::on_hash(|| {});
        verifying::on_verify(|_| {});
        Started {
            result: result.unwrap(),
            verified: verified.take(),
        }
    }

    fn refused(started: Started) -> (runner::Failure, Vec<(u32, bool)>) {
        let failure = started
            .result
            .err()
            .expect("the companion process was let run");
        (failure, started.verified)
    }

    fn work_folder(dir: &Path) -> PathBuf {
        let work = dir.join("work");
        fs::create_dir(&work).unwrap();
        work
    }

    /// The refused start began to verify exactly one process, which was still stopped then, and
    /// the reaper reaped that process killed. It was never resumed, so it left no mark.
    fn assert_never_ran(
        verified: &[(u32, bool)],
        reaped: &mpsc::Receiver<(u32, ExitStatus)>,
        work: &Path,
    ) {
        let [(pid, stopped)] = verified else {
            panic!("the start verified these processes: {verified:?}");
        };
        assert!(
            stopped,
            "the companion process was not stopped when its verification began"
        );
        assert_killed(wait_reaped(reaped, *pid));
        assert!(
            !work.join("marked").exists(),
            "a refused companion process ran"
        );
    }

    /// Starts `program` without any check, as only the tests can, and waits for it to mark `work`.
    fn assert_runs_unchecked(program: &Path, work: &Path) {
        let mut child = ChildProcess::spawn(program, &["mark".into()], work).unwrap();
        let output = child.capture(GUARD, &AtomicBool::new(false)).unwrap();
        assert!(output.status.success());
        assert!(work.join("marked").exists());
    }

    #[test]
    fn a_signed_companion_runs_once_its_process_is_confirmed() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, _) = app_with_signed_companion(&dir.0);
        let started = start(&app, &["capabilities"], &dir.0, || {});
        assert!(matches!(started.verified[..], [(_, true)]));
        let mut child = started
            .result
            .unwrap_or_else(|failure| panic!("{}", failure.message));
        let output = child.capture(GUARD, &AtomicBool::new(false)).unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&output.stdout).trim(),
            r#"{"version":"1.1.1"}"#
        );
        let work = work_folder(&dir.0);
        let mut child = start(&app, &["mark"], &work, || {}).result.unwrap();
        assert!(child
            .capture(GUARD, &AtomicBool::new(false))
            .unwrap()
            .status
            .success());
        assert!(work.join("marked").exists());
    }

    /// A companion whose only code directory is SHA-1 runs: the code directory hash the kernel
    /// reports for it is that SHA-1 one. (Current `codesign` signs SHA-1 only alongside SHA-256,
    /// so the SHA-256 code directory is taken out of the signature's index.)
    #[cfg(target_arch = "x86_64")]
    #[test]
    fn a_companion_signed_with_sha1_alone_runs_once_its_process_is_confirmed() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_companion(&dir.0, |tool| {
            signed_stub_with(
                tool,
                "org.test.companion",
                &["--digest-algorithm=sha1,sha256"],
            );
            let mut bytes = fs::read(tool).unwrap();
            assert_eq!(spawn_verify::hide_alternate_code_directories(&mut bytes), 1);
            fs::write(tool, bytes).unwrap();
        });
        let details = Command::new("/usr/bin/codesign")
            .args(["-d", "-vvv"])
            .arg(&tool)
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&details.stderr).contains("\nHash choices=sha1\n"),
            "{}",
            String::from_utf8_lossy(&details.stderr)
        );
        assert_eq!(
            spawn_verify::hashes_of(&fs::read(&tool).unwrap()).map(|hashes| hashes.len()),
            Ok(1)
        );
        let work = work_folder(&dir.0);
        let mut child = start(&app, &["mark"], &work, || {})
            .result
            .unwrap_or_else(|failure| panic!("{}", failure.message));
        assert!(child
            .capture(GUARD, &AtomicBool::new(false))
            .unwrap()
            .status
            .success());
        assert!(work.join("marked").exists());
    }

    /// Another signed program takes the companion's path after the hash: its process is stopped
    /// before it runs. Started on its own, the same program does run.
    #[test]
    fn a_companion_replaced_after_its_hash_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_signed_companion(&dir.0);
        let replacement = dir.0.join("replacement");
        signed_stub(&replacement, "org.test.replacement");
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let (from, to) = (replacement, tool.clone());
        let (failure, verified) = refused(start(&app, &["mark"], &work, move || {
            fs::rename(&from, &to).unwrap()
        }));
        assert_eq!(failure.code, RunCode::AppChanged);
        assert_eq!(failure.message, spawn_verify::OTHER_FILE);
        assert_never_ran(&verified, &reaped, &work);
        assert_runs_unchecked(&tool, &work);
    }

    /// The companion file itself is written after the hash: the same file runs, with other bytes,
    /// so its process is stopped before it runs. An intact signed copy of the stub, started on its
    /// own, does run.
    #[test]
    fn a_companion_written_in_place_after_its_hash_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_signed_companion(&dir.0);
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let path = tool.clone();
        let (failure, verified) = refused(start(&app, &["mark"], &work, move || {
            // One byte of the stub's text, rewritten through a handle on the same file.
            let text = b"unexpected arguments";
            let at = fs::read(&path)
                .unwrap()
                .windows(text.len())
                .position(|part| part == text)
                .expect("the stub's panic text");
            let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
            file.seek(SeekFrom::Start(at as u64)).unwrap();
            file.write_all(b"U").unwrap();
        }));
        assert_eq!(failure.code, RunCode::AppChanged);
        assert_eq!(failure.message, spawn_verify::CHANGED);
        assert_never_ran(&verified, &reaped, &work);
        let control = dir.0.join("control");
        signed_stub(&control, "org.test.companion");
        assert_runs_unchecked(&control, &work);
    }

    /// The companion file is rewritten in place after the hash with a copy of the stub signed
    /// under another identifier of the same length: the process runs the same file, but the code
    /// directory hash the kernel reports for it is not one the hashed bytes carry.
    #[test]
    fn a_companion_rewritten_in_place_with_another_signature_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_signed_companion(&dir.0);
        let other = dir.0.join("other");
        signed_stub(&other, "org.test.companiom");
        let other = fs::read(&other).unwrap();
        let original = fs::read(&tool).unwrap();
        assert_eq!(other.len(), original.len());
        assert_ne!(
            spawn_verify::hashes_of(&other),
            spawn_verify::hashes_of(&original)
        );
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let path = tool.clone();
        let (failure, verified) = refused(start(&app, &["mark"], &work, move || {
            let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
            file.write_all(&other).unwrap();
        }));
        assert_eq!(failure.code, RunCode::AppChanged);
        assert_eq!(failure.message, spawn_verify::OTHER_CODE);
        assert_never_ran(&verified, &reaped, &work);
    }

    /// The pipeline is stopped while its process is being verified. The process passes every
    /// check, but its step is no longer live, so it is never resumed: it is killed and reaped.
    #[test]
    fn a_companion_stopped_during_its_verification_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, _) = app_with_signed_companion(&dir.0);
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let stopped = Arc::new(AtomicBool::new(false));
        let stop = stopped.clone();
        let (failure, verified) = refused(start_limited(
            &app,
            &["mark"],
            &work,
            || {},
            GUARD,
            stopped,
            move |_, _| stop.store(true, Ordering::Release),
        ));
        assert_eq!(failure.code, RunCode::Timeout);
        assert_eq!(failure.message, runner::PIPELINE_ENDED);
        assert_never_ran(&verified, &reaped, &work);
    }

    /// The step's time runs out while its process is being verified: likewise never resumed.
    #[test]
    fn a_companion_whose_step_times_out_during_its_verification_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, _) = app_with_signed_companion(&dir.0);
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let (failure, verified) = refused(start_limited(
            &app,
            &["mark"],
            &work,
            || {},
            Duration::from_millis(500),
            Arc::new(AtomicBool::new(false)),
            |_, deadline| {
                while Instant::now() < deadline {
                    thread::sleep(deadline.saturating_duration_since(Instant::now()));
                }
            },
        ));
        assert_eq!(failure.code, RunCode::Timeout);
        assert_eq!(failure.message, runner::PIPELINE_ENDED);
        assert_never_ran(&verified, &reaped, &work);
    }

    /// The companion's path becomes a script whose interpreter line names the hashed file by a
    /// second name made before the hash: the kernel would run the hashed file, with other
    /// arguments, so its process is stopped before it runs.
    #[test]
    fn a_companion_started_through_an_interpreter_line_never_runs() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_signed_companion(&dir.0);
        let alias = dir.0.join("alias");
        fs::hard_link(&tool, &alias).unwrap();
        // Run as `alias mark <tool> mark`, the stub would mark.
        let script = dir.0.join("script");
        fs::write(&script, format!("#!{} mark\n", alias.display())).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        let work = work_folder(&dir.0);
        let reaped = reaped::watch();
        let (from, to) = (script, tool.clone());
        let (failure, verified) = refused(start(&app, &["mark"], &work, move || {
            fs::rename(&from, &to).unwrap()
        }));
        assert_eq!(failure.code, RunCode::AppChanged);
        assert_eq!(failure.message, spawn_verify::NOT_DIRECT);
        assert_never_ran(&verified, &reaped, &work);
        assert_runs_unchecked(&tool, &work);
    }

    /// A companion that is a script is refused before anything starts, though a consent may
    /// record it. (An unsigned Mach-O program fails the strict signature check when the app is
    /// chosen; `spawn_verify` refuses one at the start as well.)
    #[test]
    fn a_companion_script_never_starts() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let (app, tool) = app_with_signed_companion(&dir.0);
        let work = work_folder(&dir.0);
        let script = dir.0.join("script");
        fs::write(&script, b"#!/bin/sh\n/usr/bin/touch marked\n").unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        fs::rename(&script, &tool).unwrap();
        let (failure, verified) = refused(start(&app, &["mark"], &work, || {}));
        assert_eq!(failure.code, RunCode::ToolMissing);
        assert_eq!(failure.message, spawn_verify::NOT_NATIVE);
        assert!(verified.is_empty(), "a process was started: {verified:?}");
        assert!(!work.join("marked").exists());
    }

    /// A companion process starts with the launching thread's blocked signals, as a process
    /// `std::process::Command` starts does.
    #[test]
    fn a_companion_process_keeps_the_launching_threads_signal_mask() {
        let _guard = companion_test_guard();
        let dir = TestDir::new();
        let cwd = dir.0.clone();
        // A thread of its own, so the blocked signal stays with it.
        thread::spawn(move || {
            let mut blocked: libc::sigset_t = 0;
            // Room for the mask as the stub prints it.
            let mut mask = [0u8; 128];
            // SAFETY: valid signal sets; this changes only this thread's own mask, then reads it.
            unsafe {
                libc::sigemptyset(&mut blocked);
                libc::sigaddset(&mut blocked, libc::SIGUSR2);
                assert_eq!(
                    libc::pthread_sigmask(libc::SIG_BLOCK, &blocked, ptr::null_mut()),
                    0
                );
                assert_eq!(
                    libc::pthread_sigmask(libc::SIG_SETMASK, ptr::null(), mask.as_mut_ptr().cast()),
                    0
                );
            }
            let launching: String = mask.iter().map(|byte| format!("{byte:02x}")).collect();
            let mut companion =
                ChildProcess::spawn(rust_stub(), &["signal-mask".into()], &cwd).unwrap();
            let companion = companion.capture(GUARD, &AtomicBool::new(false)).unwrap();
            let standard = Command::new(rust_stub())
                .arg("signal-mask")
                .current_dir(&cwd)
                .output()
                .unwrap();
            assert!(companion.status.success() && standard.status.success());
            assert_eq!(String::from_utf8_lossy(&companion.stdout).trim(), launching);
            assert_eq!(companion.stdout, standard.stdout);
            // macOS's sigset_t holds signal n at bit n - 1.
            let bits = u32::from_ne_bytes(mask[..4].try_into().unwrap());
            assert_ne!(bits & (1 << (libc::SIGUSR2 - 1)), 0);
        })
        .join()
        .unwrap();
    }
}
