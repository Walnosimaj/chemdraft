//! Linux only: make the native Open and Save choosers transient for the window that asked.
//!
//! tauri-plugin-dialog 2.7.1 gives `open` the calling window as its parent only on Windows and macOS
//! (`#[cfg(any(windows, target_os = "macos"))]`). It gives `save` one on every desktop, but rfd
//! 0.16's GTK backend ignores it: it builds every chooser with
//! `gtk_file_chooser_native_new(title, NULL, …)`.
//! Without WM_TRANSIENT_FOR the window manager does not keep the chooser above the document, so one
//! click on the document window buried it and the Open or Save looked as if nothing had happened.
//!
//! Neither dependency can be given a parent from outside, so every Linux build serves `open` and
//! `save` itself (`appimage_dialogs`), and each handler calls [`begin_file_chooser`] once its
//! arguments are decoded and before it builds the chooser. That claims the app-wide
//! [`ChooserSlot`] and arms a short poll on GTK's main thread. When GTK shows the chooser in
//! process (a `GtkFileChooserDialog`, also GTK's own fallback when a portal was asked for but is
//! not there), the poll finds it once it is shown (`gtk_native_dialog_run` dispatches timeouts in
//! its nested loop) and makes it transient for the window that asked, or for the document window
//! when that one is hidden (palettes are hidden while a file panel is up). A true portal chooser
//! is out of process: the poll never sees a candidate and leaves it alone. macOS and Windows never
//! compile any of this.
//!
//! Nothing GTK shows ties a chooser to the request that opened it: titles repeat, and two windows
//! can ask at overlapping times. So only one request may be in flight at a time, app-wide, and its
//! poll considers only choosers created after it started. The command holds the slot from its
//! decoded arguments until it returns ([`ChooserRequest`]): a selection, a cancel and an error all
//! free it at once, and a poll that gives up does not. A request from any window while another is
//! in flight opens nothing and is refused with [`ALREADY_OPEN`], which the frontend reports as it
//! reports a second dialog in one window.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

/// The rejection a refused request gets. The frontend matches it exactly: it is
/// `FILE_DIALOG_ALREADY_OPEN_STATUS` in `apps/desktop/src/fileDialogGuard.ts`.
const ALREADY_OPEN: &str = "A file dialog is already open";

/// The error a refused `open` or `save` returns. The dialog plugin serializes an I/O error as its
/// message alone, so the frontend receives exactly [`ALREADY_OPEN`].
fn refusal() -> tauri_plugin_dialog::Error {
    tauri_plugin_dialog::Error::Io(std::io::Error::other(ALREADY_OPEN))
}

/// Whether a dialog-plugin command opens a file chooser (`message`, `ask` and `confirm` do not):
/// the commands `AppImageDialogs` serves through its own `open` and `save` handlers.
pub(crate) fn opens_chooser(command: &str) -> bool {
    matches!(command, "open" | "save")
}

/// The one chooser request that may be in flight at a time, app-wide.
struct ChooserSlot {
    busy: AtomicBool,
}

impl ChooserSlot {
    const fn new() -> Self {
        Self {
            busy: AtomicBool::new(false),
        }
    }

    /// Take the slot for one `open` or `save`, or `None` while another request holds it.
    fn begin(&self) -> Option<ChooserRequest<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| ChooserRequest {
                slot: self,
                done: Arc::new(AtomicBool::new(false)),
            })
    }
}

/// Held by an `open` or `save` command until it returns, whatever it returns. Dropping it marks
/// the request done, which stops its poll, and only then frees [`ChooserSlot`]: the next request's
/// chooser can only appear after this one's poll has been told to stop.
pub(crate) struct ChooserRequest<'a> {
    slot: &'a ChooserSlot,
    done: Arc<AtomicBool>,
}

impl ChooserRequest<'_> {
    /// The poll for this request's chooser. It shares only whether the request is done; the slot
    /// stays with the request, so the poll ending (timeout, or never run) frees nothing.
    fn poll(&self) -> ChooserPoll {
        ChooserPoll {
            done: Arc::clone(&self.done),
        }
    }
}

impl Drop for ChooserRequest<'_> {
    fn drop(&mut self) {
        self.done.store(true, Ordering::Release);
        self.slot.busy.store(false, Ordering::Release);
    }
}

/// What the GTK poll for one request keeps: whether that request is done.
struct ChooserPoll {
    done: Arc<AtomicBool>,
}

/// What one poll does.
#[derive(Debug, PartialEq, Eq)]
enum PollAction {
    /// Make the chooser at this index transient for the owner, and stop.
    Parent(usize),
    Wait,
    /// Stop without parenting: the request is done, or the time is up.
    Stop,
}

impl ChooserPoll {
    /// One poll of the GTK toplevels. A request that is done stops its poll before anything else,
    /// so a chooser seen afterwards, which can only be a later request's, is never parented by it.
    fn next(
        &self,
        choosers: &[ChooserView],
        owner: bool,
        elapsed: std::time::Duration,
    ) -> PollAction {
        if self.done.load(Ordering::Acquire) {
            return PollAction::Stop;
        }
        let ours = pick_chooser(choosers);
        match (poll_step(ours.is_some(), owner, elapsed), ours) {
            (PollStep::Parent, Some(index)) => PollAction::Parent(index),
            (PollStep::Wait, _) => PollAction::Wait,
            (PollStep::Parent, None) | (PollStep::GiveUp, _) => PollAction::Stop,
        }
    }
}

/// What the poll sees of one file chooser toplevel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ChooserView {
    /// Created after this request's poll started; anything older belongs to an earlier request.
    new: bool,
    has_parent: bool,
    visible: bool,
}

/// Which chooser is this request's: the only parentless chooser created since the request, once it
/// is shown. With none, or with several (one may be an earlier request's that appeared late), wait
/// rather than guess. A chooser that is not shown yet is not parented:
/// `GtkFileChooserNative` resets the transient parent when it shows the dialog.
fn pick_chooser(choosers: &[ChooserView]) -> Option<usize> {
    let mut candidates = choosers
        .iter()
        .enumerate()
        .filter(|(_, chooser)| chooser.new && !chooser.has_parent);
    match (candidates.next(), candidates.next()) {
        (Some((index, chooser)), None) if chooser.visible => Some(index),
        _ => None,
    }
}

/// How long the poll looks for its chooser. A request can wait for a free async worker on a slow
/// machine before rfd builds the chooser, so this is generous. It bounds only the poll: the
/// request keeps [`ChooserSlot`] until its command returns.
const CHOOSER_WAIT: std::time::Duration = std::time::Duration::from_secs(30);

/// What one poll decides from what it found.
#[derive(Debug, PartialEq, Eq)]
enum PollStep {
    Parent,
    Wait,
    /// Stop without parenting: the time is up.
    GiveUp,
}

/// Parent as soon as both the chooser and a visible owner exist; otherwise wait up to
/// [`CHOOSER_WAIT`]. Bounded by time, not by callbacks, which a busy main loop delivers late.
fn poll_step(found: bool, owner: bool, elapsed: std::time::Duration) -> PollStep {
    if found && owner {
        PollStep::Parent
    } else if elapsed < CHOOSER_WAIT {
        PollStep::Wait
    } else {
        PollStep::GiveUp
    }
}

#[cfg(target_os = "linux")]
pub(crate) use linux::begin_file_chooser;

#[cfg(target_os = "linux")]
mod linux {
    use super::{refusal, ChooserPoll, ChooserRequest, ChooserSlot, ChooserView, PollAction};
    use tauri::{Manager, Runtime, Window};

    /// How often the poll looks for the chooser and its owner.
    const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(25);

    /// Held by one `open` or `save` command, from its decoded arguments until it returns.
    static CHOOSER_SLOT: ChooserSlot = ChooserSlot::new();

    /// Begin one `open` or `save` for `caller`: claim the app-wide slot, or refuse with
    /// `ALREADY_OPEN` while another window's request is in flight; then arm the parenting poll on
    /// GTK's main thread and wait (without blocking that thread) until it has taken its snapshot
    /// of the choosers that already exist, so the chooser the builder is about to open is new to
    /// it. The caller keeps the returned request in a named binding until it returns. If the poll
    /// cannot be armed, the request fails and its claim is released.
    pub(crate) async fn begin_file_chooser<R: Runtime>(
        caller: Window<R>,
    ) -> tauri_plugin_dialog::Result<ChooserRequest<'static>> {
        let request = CHOOSER_SLOT.begin().ok_or_else(refusal)?;
        let poll = request.poll();
        let (armed, on_armed) = tokio::sync::oneshot::channel::<()>();
        let owner = caller.clone();
        caller.run_on_main_thread(move || {
            arm_poll(owner, poll);
            let _ = armed.send(());
        })?;
        on_armed.await.map_err(|_| {
            std::io::Error::other("The file chooser could not be prepared on the main thread")
        })?;
        Ok(request)
    }

    /// On GTK's main thread: note the choosers that exist now, then poll for this request's chooser
    /// and make it transient for `caller`, or for the document window while `caller` is hidden. The
    /// poll stops once it has parented, once the request is done, or after `CHOOSER_WAIT`.
    fn arm_poll<R: Runtime>(caller: Window<R>, poll: ChooserPoll) {
        use gtk::prelude::{Cast, GtkWindowExt, ObjectExt, WidgetExt};

        let app = caller.app_handle().clone();
        let choosers = || {
            gtk::Window::list_toplevels()
                .into_iter()
                .filter_map(|widget| widget.downcast::<gtk::FileChooserDialog>().ok())
                .collect::<Vec<gtk::FileChooserDialog>>()
        };
        // Weak, so a finalized earlier chooser never matches a new one at its address.
        let earlier: Vec<gtk::glib::WeakRef<gtk::FileChooserDialog>> = choosers()
            .iter()
            .map(|chooser| chooser.downgrade())
            .collect();
        let owner = move || {
            caller
                .gtk_window()
                .ok()
                .filter(|window| window.is_visible())
                .or_else(|| crate::appimage_dialogs::visible_document_parent(&app))
        };
        let started = std::time::Instant::now();
        let _ = gtk::glib::timeout_add_local(POLL_INTERVAL, move || {
            let choosers = choosers();
            let views: Vec<ChooserView> = choosers
                .iter()
                .map(|chooser| ChooserView {
                    new: !earlier
                        .iter()
                        .any(|old| old.upgrade().as_ref() == Some(chooser)),
                    has_parent: chooser.transient_for().is_some(),
                    visible: chooser.is_visible(),
                })
                .collect();
            let parent = owner();
            match poll.next(&views, parent.is_some(), started.elapsed()) {
                PollAction::Parent(index) => {
                    if let (Some(chooser), Some(parent)) = (choosers.get(index), parent) {
                        chooser.set_transient_for(Some(parent.upcast_ref::<gtk::Window>()));
                    }
                    gtk::glib::ControlFlow::Break
                }
                PollAction::Wait => gtk::glib::ControlFlow::Continue,
                PollAction::Stop => gtk::glib::ControlFlow::Break,
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `AppImageDialogs::extend_api` serves exactly these through its own handlers (which hold the
    /// slot); every other dialog command keeps its existing route.
    #[test]
    fn only_open_and_save_open_a_chooser() {
        assert!(opens_chooser("open"));
        assert!(opens_chooser("save"));
        for command in ["message", "ask", "confirm", "", "Open", "save_file"] {
            assert!(!opens_chooser(command), "{command}");
        }
    }

    #[test]
    fn the_refusal_is_the_status_the_frontend_reports() {
        let guard = include_str!("../../src/fileDialogGuard.ts");
        assert!(guard.contains(&format!(
            "export const FILE_DIALOG_ALREADY_OPEN_STATUS = \"{ALREADY_OPEN}\";"
        )));
    }

    #[test]
    fn a_second_request_is_refused_while_one_is_in_flight() {
        let slot = ChooserSlot::new();
        let first = slot.begin();
        assert!(first.is_some());
        // Window B asks while window A's command is in flight: refused, whichever window asks.
        assert!(slot.begin().is_none());
        assert!(slot.begin().is_none());
        drop(first);
        // A's command returned: the next request goes through.
        let second = slot.begin();
        assert!(second.is_some());
        assert!(slot.begin().is_none());
    }

    #[test]
    fn the_refusal_reaches_the_frontend_as_the_bare_message() {
        assert_eq!(
            serde_json::to_value(refusal()).unwrap(),
            serde_json::json!(ALREADY_OPEN)
        );
    }

    /// One `open` or `save`, shaped as the handlers are: the request is taken after the arguments
    /// are decoded, its poll is armed (and kept alive in `polls`, as GTK's timeout keeps it), and
    /// the named binding holds the request until the command returns `outcome`.
    fn command(
        slot: &ChooserSlot,
        polls: &mut Vec<ChooserPoll>,
        outcome: Result<Option<&str>, &str>,
    ) -> Result<Option<String>, String> {
        let _request = slot.begin().ok_or_else(|| ALREADY_OPEN.to_owned())?;
        polls.push(_request.poll());
        outcome
            .map(|picked| picked.map(str::to_owned))
            .map_err(str::to_owned)
    }

    #[test]
    fn selection_cancel_and_error_free_the_slot_when_the_command_returns() {
        let ms = std::time::Duration::from_millis;
        let slot = ChooserSlot::new();
        for outcome in [
            Ok(Some("/tmp/a.cdxml")),
            Ok(None),
            Err("the chooser failed"),
        ] {
            let mut polls = Vec::new();
            // No chooser has appeared yet, and the poll is still armed.
            assert_eq!(
                command(&slot, &mut polls, outcome),
                outcome
                    .map(|picked| picked.map(str::to_owned))
                    .map_err(str::to_owned)
            );
            let next = slot.begin();
            assert!(next.is_some(), "{outcome:?}: the slot is still held");
            drop(next);
            // The finished request's poll stops instead of waiting out CHOOSER_WAIT.
            assert_eq!(polls[0].next(&[], true, ms(25)), PollAction::Stop);
        }
    }

    #[test]
    fn a_request_keeps_the_slot_after_its_poll_ends_until_the_command_returns() {
        let slot = ChooserSlot::new();
        let request = slot.begin().expect("free");
        let poll = request.poll();
        // No GTK chooser ever appears (an out-of-process portal chooser, or a slow builder): the
        // poll times out and GTK drops it.
        assert_eq!(poll.next(&[], true, CHOOSER_WAIT), PollAction::Stop);
        drop(poll);
        // The command is still waiting on its chooser: a second request is refused.
        assert!(slot.begin().is_none());
        drop(request);
        assert!(slot.begin().is_some());
    }

    #[test]
    fn a_poll_for_a_completed_command_never_parents_the_next_chooser() {
        let ms = std::time::Duration::from_millis;
        let slot = ChooserSlot::new();
        let shown = [view(true, false, true)];
        let request = slot.begin().expect("free");
        let poll = request.poll();
        assert_eq!(poll.next(&shown, true, ms(25)), PollAction::Parent(0));
        drop(request);
        // Its chooser closed before the poll saw it; a visible candidate now is someone else's.
        assert_eq!(poll.next(&shown, true, ms(50)), PollAction::Stop);
        let next = slot.begin().expect("free");
        assert_eq!(poll.next(&shown, true, ms(75)), PollAction::Stop);
        // The next request's own poll is the one that parents it.
        assert_eq!(
            next.poll().next(&shown, true, ms(25)),
            PollAction::Parent(0)
        );
    }

    #[test]
    fn a_gtk_fallback_under_a_portal_preference_is_parented() {
        let ms = std::time::Duration::from_millis;
        let previous = std::env::var_os("GTK_USE_PORTAL");
        std::env::set_var("GTK_USE_PORTAL", "1");
        let slot = ChooserSlot::new();
        let request = slot.begin().expect("free");
        // The request is held whatever GTK will choose.
        let refused = slot.begin().is_none();
        let poll = request.poll();
        // A true portal chooser is out of process: no GTK candidate, so nothing is parented.
        let portal = poll.next(&[], true, ms(25));
        // Two indistinguishable candidates are left alone.
        let two = [view(true, false, true), view(true, false, true)];
        let ambiguous = poll.next(&two, true, ms(50));
        // GTK fell back to its in-process chooser: the new visible parentless one is parented.
        let fallback = poll.next(
            &[view(false, false, true), view(true, false, true)],
            true,
            ms(75),
        );
        match previous {
            Some(value) => std::env::set_var("GTK_USE_PORTAL", value),
            None => std::env::remove_var("GTK_USE_PORTAL"),
        }
        assert!(refused);
        assert_eq!(portal, PollAction::Wait);
        assert_eq!(ambiguous, PollAction::Wait);
        assert_eq!(fallback, PollAction::Parent(1));
    }

    #[test]
    fn the_slot_admits_one_request_across_threads() {
        static SLOT: ChooserSlot = ChooserSlot::new();
        let barrier = std::sync::Barrier::new(8);
        let granted = std::sync::atomic::AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    barrier.wait();
                    if let Some(request) = SLOT.begin() {
                        granted.fetch_add(1, Ordering::SeqCst);
                        // Hold it until every thread has tried.
                        barrier.wait();
                        drop(request);
                    } else {
                        barrier.wait();
                    }
                });
            }
        });
        assert_eq!(granted.load(Ordering::SeqCst), 1);
        assert!(SLOT.begin().is_some());
    }

    fn view(new: bool, has_parent: bool, visible: bool) -> ChooserView {
        ChooserView {
            new,
            has_parent,
            visible,
        }
    }

    #[test]
    fn the_only_new_shown_parentless_chooser_is_parented() {
        let choosers = [
            // An earlier request's, parented to its own window.
            view(false, true, true),
            // An earlier request's that was never parented: not this request's.
            view(false, false, true),
            view(true, false, true),
        ];
        assert_eq!(pick_chooser(&choosers), Some(2));
    }

    #[test]
    fn another_request_s_chooser_is_never_taken() {
        // Window A's chooser, shown before this request and never parented (A's owner was hidden
        // until its poll gave up), is the only parentless one: the old rule parented it to B.
        assert_eq!(pick_chooser(&[view(false, false, true)]), None);
        // This request's chooser appeared beside it.
        assert_eq!(
            pick_chooser(&[view(false, false, true), view(true, false, true)]),
            Some(1)
        );
    }

    #[test]
    fn nothing_is_parented_when_unsure_or_nothing_is_shown() {
        assert_eq!(pick_chooser(&[]), None);
        // Not shown yet: GtkFileChooserNative would reset the parent when it shows it.
        assert_eq!(pick_chooser(&[view(true, false, false)]), None);
        // Already parented (a later poll of this one).
        assert_eq!(pick_chooser(&[view(true, true, true)]), None);
        // Two new parentless choosers, whatever their titles: do not guess.
        let two = [view(true, false, true), view(true, false, true)];
        assert_eq!(pick_chooser(&two), None);
        // Nor when the other one is not shown yet.
        let one_hidden = [view(true, false, true), view(true, false, false)];
        assert_eq!(pick_chooser(&one_hidden), None);
    }

    #[test]
    fn the_poll_parents_once_both_exist_and_gives_up_after_the_wait() {
        let ms = std::time::Duration::from_millis;
        assert_eq!(poll_step(false, true, ms(25)), PollStep::Wait);
        assert_eq!(poll_step(true, false, ms(25)), PollStep::Wait);
        assert_eq!(poll_step(true, true, ms(25)), PollStep::Parent);
        // A slow machine: the chooser appears long after the request.
        assert_eq!(
            poll_step(true, true, CHOOSER_WAIT - ms(1)),
            PollStep::Parent
        );
        assert_eq!(poll_step(false, true, CHOOSER_WAIT), PollStep::GiveUp);
        assert_eq!(poll_step(true, false, CHOOSER_WAIT), PollStep::GiveUp);
        // Found with an owner is parented even at the limit.
        assert_eq!(poll_step(true, true, CHOOSER_WAIT), PollStep::Parent);
    }
}
