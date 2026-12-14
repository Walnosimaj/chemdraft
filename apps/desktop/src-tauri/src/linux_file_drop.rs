//! Linux: a file dropped from the file manager soon after the pointer stopped was lost, silently.
//!
//! An XDND source drops only on a target that has accepted the drag. Nothing in wry, tao or Tauri
//! accepts; WebKitGTK does, but only after it has the file list and the page has answered
//! `dragover`. A release before that makes the source cancel: GTK sends only `drag-leave`, which wry
//! ignores while it has no file list (wry 0.55.1 `webkitgtk/drag_drop.rs`). On the Fedora KDE VM a
//! drop was lost unless the pointer was held still for 1.5-2 s.
//!
//! So this accepts (`gdk_drag_status(COPY)`) as soon as wry holds the file list: our
//! `drag-data-received` handler runs right after wry's, which has stored the paths, so the drop it
//! allows reaches wry's `drag-drop` handler with them. Later positions are answered the same way.
//! When a file drag still ends over the page without a drop, this emits
//! [`DOCUMENT_FILE_DROP_MISSED_EVENT`] and writes one line to stderr; the page shows a status.

use std::time::{Duration, Instant};

/// Sent to the document window when a file drag ended over it without a drop.
pub(crate) const DOCUMENT_FILE_DROP_MISSED_EVENT: &str = "chemdraft://document-file-drop-missed";

/// Pointer events do not reach the page during a drag, so ordinary pointer input this soon after a
/// file drag left the page means the drag ended here.
const RETURN_WINDOW: Duration = Duration::from_millis(400);
/// Matches the pointer-return window, giving prompt feedback without a separate timing policy.
const SETTLE: Duration = RETURN_WINDOW;
/// GTK logical pixels. A fast pass also gets twice its last motion step as margin.
const EDGE_MARGIN: f64 = 24.0;

/// Files from another program: a URI list, and no source widget in this process.
fn is_external_file_drag<S: AsRef<str>>(
    in_process: bool,
    targets: impl IntoIterator<Item = S>,
) -> bool {
    !in_process
        && targets
            .into_iter()
            .any(|target| target.as_ref() == "text/uri-list")
}

#[derive(Clone, Copy)]
struct Step {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    length: f64,
}

#[derive(Clone, Copy)]
struct Pending {
    token: u64,
    at: Instant,
    interior: bool,
}

/// The file drag over the page; `D` identifies a drag (its `gdk::DragContext` on Linux).
struct DropWatch<D> {
    /// The current drag, whether it is accepted, and its last sampled position.
    over: Option<(D, bool, Option<Step>)>,
    /// A leave that may have been a cancelled drop, with its timer generation.
    pending: Option<Pending>,
    next_token: u64,
}

impl<D> Default for DropWatch<D> {
    fn default() -> Self {
        Self {
            over: None,
            pending: None,
            next_token: 0,
        }
    }
}

impl<D: PartialEq> DropWatch<D> {
    /// A position for `drag`; true when it is already accepted (answer this position too).
    fn position(&mut self, drag: D, x: f64, y: f64, width: f64, height: f64) -> bool {
        let (accepted, previous) = match &self.over {
            Some((current, accepted, last)) if *current == drag => (*accepted, *last),
            _ => (false, None),
        };
        let length = previous.map_or(0.0, |last| (x - last.x).hypot(y - last.y));
        self.over = Some((
            drag,
            accepted,
            Some(Step {
                x,
                y,
                width,
                height,
                length,
            }),
        ));
        self.pending = None;
        accepted
    }

    /// wry now holds `drag`'s file list; true when that drag is still over the page (accept it).
    fn file_list(&mut self, drag: &D) -> bool {
        match &mut self.over {
            Some((current, accepted, _)) if current == drag => {
                *accepted = true;
                self.pending = None;
                true
            }
            _ => false,
        }
    }

    /// `for_drop`: GTK sends `drag-leave` just ahead of `drag-drop`; that leave is not a miss.
    /// The returned token arms a timer only when the last position was clearly inside the page.
    fn leave(&mut self, drag: &D, for_drop: bool, now: Instant) -> Option<u64> {
        let current = matches!(&self.over, Some((current, _, _)) if current == drag);
        if for_drop {
            if current {
                self.over = None;
            }
            self.pending = None;
            return None;
        }
        if !current {
            return None;
        }
        let last = match &self.over {
            Some((_, _, last)) => *last,
            _ => None,
        };
        self.over = None;
        self.pending = None;
        let token = self.next_token;
        self.next_token = self.next_token.wrapping_add(1);
        let interior = last.is_some_and(|last| {
            let edge = last
                .x
                .min(last.y)
                .min(last.width - last.x)
                .min(last.height - last.y);
            edge > EDGE_MARGIN.max(2.0 * last.length)
        });
        self.pending = Some(Pending {
            token,
            at: now,
            interior,
        });
        interior.then_some(token)
    }

    /// A timer for this generation settled with no re-entry or drop; report at most once.
    fn settle(&mut self, token: u64, now: Instant) -> bool {
        match self.pending {
            Some(pending)
                if pending.token == token
                    && now.saturating_duration_since(pending.at) >= SETTLE =>
            {
                self.pending = None;
                pending.interior
            }
            _ => false,
        }
    }

    /// A drop started, so neither an old timer nor pointer return may report a miss.
    fn dropped(&mut self) {
        self.over = None;
        self.pending = None;
    }

    /// Ordinary pointer input is back on the page; true (once) when a file drag left it a moment
    /// ago, which only happens when the drag ended here without a drop.
    fn pointer_returned(&mut self, now: Instant) -> bool {
        self.pending.take().is_some_and(|pending| {
            now.saturating_duration_since(pending.at) <= RETURN_WINDOW
        })
    }
}

/// Installed on each document webview by the document-only ready hook in
/// `webview_recovery::plugin`.
#[cfg(target_os = "linux")]
pub(super) fn install<R: tauri::Runtime>(webview: tauri::Webview<R>) {
    use gtk::{gdk, glib, prelude::*};
    use std::{cell::RefCell, rc::Rc};
    use tauri::Emitter;

    /// wry's `info` for `text/uri-list` (wry 0.55.1 `drag_drop.rs:79`).
    const WRY_URI_LIST_INFO: u32 = 2;
    fn carries_files(context: &gdk::DragContext) -> bool {
        let targets = context.list_targets();
        is_external_file_drag(
            context.drag_get_source_widget().is_some(),
            targets.iter().map(|target| target.name()),
        )
    }

    let trace_enabled = matches!(std::env::var("CHEMDRAFT_DROP_TRACE").as_deref(), Ok("1"));
    let trace_started = Instant::now();
    let trace = Rc::new(move |message: &str| {
        if trace_enabled {
            eprintln!(
                "chemdraft-drop-trace: {}ms {message}",
                trace_started.elapsed().as_millis()
            );
        }
    });
    let document = webview.clone();
    if let Err(error) = webview.with_webview(move |platform| {
        let view = platform.inner();
        let watch = Rc::new(RefCell::new(DropWatch::<gdk::DragContext>::default()));
        let missed = Rc::new(move |why: &str| {
            eprintln!("ChemDraft: a dragged file was not dropped on the document window ({why})");
            if let Err(error) =
                document.emit_to(document.label(), DOCUMENT_FILE_DROP_MISSED_EVENT, ())
            {
                eprintln!("ChemDraft: could not report a missed file drop: {error}");
            }
        });

        // Connected after wry's handlers (attached when the view was built) and ahead of
        // WebKitGTK's own class handlers, which run last.
        view.connect_drag_motion({
            let watch = watch.clone();
            let trace = trace.clone();
            move |view, context, x, y, time| {
                let mut accepted = None;
                let mut status = "unchanged";
                if carries_files(context) {
                    let is_accepted = watch.borrow_mut().position(
                        context.clone(),
                        x,
                        y,
                        f64::from(view.allocated_width()),
                        f64::from(view.allocated_height()),
                    );
                    if is_accepted {
                        context.drag_status(gdk::DragAction::COPY, time);
                        status = "COPY";
                    }
                    accepted = Some(is_accepted);
                }
                trace(&format!(
                    "signal=drag-motion position=({x},{y}) selected={:?} suggested={:?} actions={:?} status={status} accepted={accepted:?} return=false",
                    context.selected_action(),
                    context.suggested_action(),
                    context.actions()
                ));
                false
            }
        });
        if trace_enabled {
            view.connect_drag_motion_after({
                let trace = trace.clone();
                move |_, context, x, y, _| {
                    trace(&format!(
                        "signal=drag-motion-after position=({x},{y}) selected={:?} suggested={:?} actions={:?} return=false",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions()
                    ));
                    false
                }
            });
        }
        view.connect_drag_data_received({
            let watch = watch.clone();
            let trace = trace.clone();
            move |_, context, x, y, data, info, time| {
                let mut accepted = None;
                let mut status = "unchanged";
                // wry stored these paths one handler ago, so the drop this allows finds them.
                if info == WRY_URI_LIST_INFO && !data.uris().is_empty() && carries_files(context) {
                    let is_accepted = watch.borrow_mut().file_list(context);
                    if is_accepted {
                        context.drag_status(gdk::DragAction::COPY, time);
                        status = "COPY";
                    }
                    accepted = Some(is_accepted);
                }
                trace(&format!(
                    "signal=drag-data-received position=({x},{y}) info={info} selected={:?} suggested={:?} actions={:?} status={status} accepted={accepted:?}",
                    context.selected_action(),
                    context.suggested_action(),
                    context.actions()
                ));
            }
        });
        view.connect_drag_leave({
            let watch = watch.clone();
            let missed = missed.clone();
            let trace = trace.clone();
            move |_, context, _| {
                let for_drop = gtk::current_event()
                    .is_some_and(|event| event.event_type() == gdk::EventType::DropStart);
                let token = watch
                    .borrow_mut()
                    .leave(context, for_drop, Instant::now());
                let pending = watch
                    .borrow()
                    .pending
                    .map(|pending| (pending.token, pending.interior));
                trace(&format!(
                    "signal=drag-leave for_drop={for_drop} selected={:?} suggested={:?} actions={:?} timer={token:?} pending={pending:?}",
                    context.selected_action(),
                    context.suggested_action(),
                    context.actions()
                ));
                if let Some(token) = token {
                    let watch = watch.clone();
                    let missed = missed.clone();
                    let trace = trace.clone();
                    glib::timeout_add_local_once(SETTLE, move || {
                        let report = watch.borrow_mut().settle(token, Instant::now());
                        trace(&format!("signal=drop-watch-settle token={token} report={report}"));
                        if report {
                            missed("the drag ended over the page without a drop");
                        }
                    });
                }
            }
        });
        // Runs only when wry declined the drop (it returns true when it takes one): no file list.
        view.connect_drag_drop({
            let watch = watch.clone();
            let missed = missed.clone();
            let trace = trace.clone();
            move |_, context, x, y, _| {
                let files = carries_files(context);
                if files {
                    watch.borrow_mut().dropped();
                }
                trace(&format!(
                    "signal=drag-drop position=({x},{y}) selected={:?} suggested={:?} actions={:?} files={files} state=idle return=false",
                    context.selected_action(),
                    context.suggested_action(),
                    context.actions()
                ));
                if files {
                    missed("the drop arrived before its file list");
                }
                false
            }
        });
        let returned = Rc::new(move |signal: &str| {
            let report = watch.borrow_mut().pointer_returned(Instant::now());
            trace(&format!("signal={signal} report={report} state=idle"));
            if report {
                missed("the drag ended before ChemDraft had accepted it");
            }
        });
        view.connect_enter_notify_event({
            let returned = returned.clone();
            move |_, _| {
                returned("enter-notify-event");
                glib::Propagation::Proceed
            }
        });
        view.connect_motion_notify_event(move |_, _| {
            returned("motion-notify-event");
            glib::Propagation::Proceed
        });
    }) {
        eprintln!("ChemDraft: could not watch file drags on the document window: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{
        is_external_file_drag, DropWatch, DOCUMENT_FILE_DROP_MISSED_EVENT, RETURN_WINDOW, SETTLE,
    };
    use std::time::{Duration, Instant};

    fn position(watch: &mut DropWatch<i32>, drag: i32, x: f64, y: f64) -> bool {
        watch.position(drag, x, y, 400.0, 300.0)
    }

    #[test]
    fn a_fast_drop_is_accepted_as_soon_as_the_file_list_is_here() {
        let mut watch = DropWatch::default();
        assert!(
            !position(&mut watch, 1, 200.0, 150.0),
            "no answer before the file list"
        );
        assert!(
            watch.file_list(&1),
            "accepted the moment wry holds the files, not after the page"
        );
        assert!(
            position(&mut watch, 1, 200.0, 150.0),
            "every later position is answered"
        );
        // The release right after: GTK's leave for the drop is not a miss.
        let now = Instant::now();
        assert_eq!(watch.leave(&1, true, now), None);
        assert!(!watch.pointer_returned(now + Duration::from_millis(10)));
    }

    #[test]
    fn a_drag_is_accepted_only_while_it_is_over_the_page() {
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let _ = watch.leave(&1, false, Instant::now());
        assert!(
            !watch.file_list(&1),
            "a file list that arrives after the drag left is not answered"
        );
        assert!(
            !position(&mut watch, 2, 200.0, 150.0),
            "the next drag starts unaccepted"
        );
        assert!(
            !watch.file_list(&1),
            "nor is the previous drag's late file list"
        );
        assert!(watch.file_list(&2));
    }

    #[test]
    fn a_drag_that_ends_over_the_page_without_a_drop_is_noticed_once() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let _ = watch.leave(&1, false, start);
        assert!(watch.pointer_returned(start + Duration::from_millis(30)));
        assert!(
            !watch.pointer_returned(start + Duration::from_millis(40)),
            "said once"
        );
        // The drag went elsewhere and the pointer came back later.
        position(&mut watch, 3, 200.0, 150.0);
        let _ = watch.leave(&3, false, start);
        assert!(!watch.pointer_returned(start + RETURN_WINDOW + Duration::from_millis(1)));
        // The drag left and came back: nothing is pending while it is over the page again.
        position(&mut watch, 4, 200.0, 150.0);
        let _ = watch.leave(&4, false, start);
        position(&mut watch, 5, 200.0, 150.0);
        assert!(!watch.pointer_returned(start + Duration::from_millis(30)));
        // Another drag's leave is ignored.
        assert_eq!(watch.leave(&4, false, start), None);
        assert!(!watch.pointer_returned(start + Duration::from_millis(30)));
    }

    #[test]
    fn a_still_pointer_after_a_cancelled_drop_is_reported_by_the_timer() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let token = watch.leave(&1, false, start).expect("interior leave");
        assert!(!watch.settle(token, start + SETTLE - Duration::from_millis(1)));
        assert!(watch.settle(token, start + SETTLE));
        assert!(!watch.settle(token, start + SETTLE), "reported only once");
    }

    #[test]
    fn pointer_return_reports_once_and_the_timer_then_stays_quiet() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let token = watch.leave(&1, false, start).expect("interior leave");
        assert!(watch.pointer_returned(start + Duration::from_millis(30)));
        assert!(!watch.settle(token, start + SETTLE));
        assert!(!watch.pointer_returned(start + SETTLE));
    }

    #[test]
    fn a_re_entry_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let token = watch.leave(&1, false, start).expect("interior leave");
        position(&mut watch, 1, 210.0, 150.0);
        assert!(!watch.settle(token, start + SETTLE));
        assert!(!watch.pointer_returned(start + SETTLE));
    }

    #[test]
    fn a_real_drop_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let token = watch.leave(&1, false, start).expect("interior leave");
        watch.dropped();
        assert!(!watch.settle(token, start + SETTLE));
        assert!(!watch.pointer_returned(start + Duration::from_millis(30)));

        position(&mut watch, 2, 200.0, 150.0);
        let token = watch.leave(&2, false, start).expect("interior leave");
        assert_eq!(watch.leave(&2, true, start), None);
        assert!(!watch.settle(token, start + SETTLE));
    }

    #[test]
    fn a_drag_leaving_by_an_edge_is_not_reported() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 10.0, 150.0);
        assert_eq!(watch.leave(&1, false, start), None);

        // The sampled point is inside, but a 100 px step makes a fast pass likely.
        position(&mut watch, 2, 200.0, 150.0);
        position(&mut watch, 2, 100.0, 150.0);
        assert_eq!(watch.leave(&2, false, start), None);
        assert!(!watch.pointer_returned(start + RETURN_WINDOW + Duration::from_millis(1)));
    }

    #[test]
    fn a_stale_timer_token_is_ignored() {
        let start = Instant::now();
        let mut watch = DropWatch::default();
        position(&mut watch, 1, 200.0, 150.0);
        let first = watch.leave(&1, false, start).expect("interior leave");
        position(&mut watch, 2, 200.0, 150.0);
        assert!(!watch.settle(first, start + SETTLE));

        let second = watch
            .leave(&2, false, start + Duration::from_millis(10))
            .expect("interior leave");
        assert_ne!(first, second);
        assert!(!watch.settle(first, start + SETTLE + Duration::from_millis(10)));
        assert!(watch.settle(second, start + SETTLE + Duration::from_millis(10)));
    }

    #[test]
    fn only_file_drags_from_another_program_are_watched() {
        assert!(is_external_file_drag(
            false,
            ["text/plain", "text/uri-list"]
        ));
        assert!(
            !is_external_file_drag(true, ["text/uri-list"]),
            "a drag inside ChemDraft"
        );
        assert!(!is_external_file_drag(false, ["text/plain", "text/html"]));
        assert!(!is_external_file_drag::<&str>(false, []));
    }

    // Checks only that both languages spell the event name alike, not that anything receives it.
    #[test]
    fn the_page_listens_for_the_same_event_name() {
        let page = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/imageDrop/dropPosition.ts"
        ));
        assert!(page.contains(&format!("= \"{DOCUMENT_FILE_DROP_MISSED_EVENT}\";")));
    }

    /// The module mirrors wry 0.55.1's drag handling (file-list info 2, paths stored before later
    /// handlers run, a taken drop returns true). Re-check `linux_file_drop.rs` when wry changes.
    #[test]
    fn wry_is_the_version_this_module_mirrors() {
        let lock: Vec<&str> = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.lock"))
            .lines()
            .collect();
        assert!(lock
            .windows(2)
            .any(|pair| pair == ["name = \"wry\"", "version = \"0.55.1\""]));
    }
}
