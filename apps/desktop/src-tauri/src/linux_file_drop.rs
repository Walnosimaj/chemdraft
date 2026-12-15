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
//!
//! A drag that leaves the page into a window on top of it (a file manager, or one of ChemDraft's
//! floating toolbars) is not a miss. On X11/XWayland the settle timer runs only for a leave whose
//! last position was inside the page with the pointer at rest; native Wayland has no timer and
//! reports only when the pointer comes back to the page. A file drag that reaches one of our other
//! webviews cancels a pending miss, and one that crossed such a webview and then ended over the
//! page with no drop is reported when the pointer comes back (it is not made to land). Ordinary
//! pointer input on such a webview means the drag ended there, so it forgets the crossing.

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
/// A leave this long after the last position came with the pointer held still: a cancelled
/// release. A drag moving into a window on top of the page leaves within a motion or two.
const AT_REST: Duration = Duration::from_millis(100);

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

/// The GDK backend the drag arrives through.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Backend {
    /// X11, including XWayland (ChemDraft's default on a Wayland session).
    X11,
    /// Native Wayland (`CHEMDRAFT_NATIVE_WAYLAND=1`): no settle timer, pointer return only.
    Wayland,
}

#[derive(Clone, Copy)]
struct Step {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    length: f64,
    /// When this position arrived.
    at: Instant,
}

#[derive(Clone, Copy)]
struct Pending {
    token: u64,
    at: Instant,
    /// The settle timer for `token` may report.
    armed: bool,
}

/// Why a miss was reported.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Miss {
    /// The drag left the page and the pointer came back: it ended here without a drop.
    EndedHere,
    /// The drag crossed one of our other webviews, then the pointer came back with no drop.
    CrossedToolbar,
}

/// What a `drag-leave` decided.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Leave {
    /// Arm a settle timer for this generation.
    timer: Option<u64>,
    /// Time from the drag's last position on the page to this leave.
    since_motion: Option<Duration>,
}

/// The file drag over the page; `D` identifies a drag (its `gdk::DragContext` on Linux).
struct DropWatch<D> {
    backend: Backend,
    /// The current drag, whether it is accepted, and its last sampled position.
    over: Option<(D, bool, Option<Step>)>,
    /// A leave that may have been a cancelled drop, with its timer generation.
    pending: Option<Pending>,
    /// When a file drag last left one of our other webviews without dropping there.
    crossed: Option<Instant>,
    next_token: u64,
}

impl<D: PartialEq> DropWatch<D> {
    fn new(backend: Backend) -> Self {
        Self {
            backend,
            over: None,
            pending: None,
            crossed: None,
            next_token: 0,
        }
    }

    /// A position for `drag` at `now`; true when it is already accepted (answer this position too).
    fn position(&mut self, drag: D, x: f64, y: f64, width: f64, height: f64, now: Instant) -> bool {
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
                at: now,
            }),
        ));
        self.pending = None;
        self.crossed = None;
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

    /// `for_drop`: GTK sends `drag-leave` just ahead of `drag-drop`; that leave is not a miss, and
    /// it ends any toolbar crossing too (wry may take the drop before our `drag-drop` handler runs).
    /// A timer is armed only on X11 for an accepted drag whose last position was clearly inside
    /// the page and at rest; any other leave waits for the pointer to come back.
    fn leave(&mut self, drag: &D, for_drop: bool, now: Instant) -> Leave {
        let current = matches!(&self.over, Some((current, _, _)) if current == drag);
        let (accepted, last) = match &self.over {
            Some((_, accepted, last)) if current => (*accepted, *last),
            _ => (false, None),
        };
        let since_motion = last.map(|last| now.saturating_duration_since(last.at));
        if for_drop {
            if current {
                self.over = None;
            }
            self.pending = None;
            self.crossed = None;
            return Leave {
                timer: None,
                since_motion,
            };
        }
        if !current {
            return Leave {
                timer: None,
                since_motion: None,
            };
        }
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
        let at_rest = since_motion.is_some_and(|gap| gap >= AT_REST);
        let armed = self.backend == Backend::X11 && accepted && interior && at_rest;
        self.pending = Some(Pending {
            token,
            at: now,
            armed,
        });
        Leave {
            timer: armed.then_some(token),
            since_motion,
        }
    }

    /// A timer for this generation settled with no re-entry or drop; report at most once.
    fn settle(&mut self, token: u64) -> bool {
        match self.pending {
            Some(pending) if pending.token == token => {
                self.pending = None;
                pending.armed
            }
            _ => false,
        }
    }

    /// A drop started, so neither an old timer nor pointer return may report a miss.
    fn dropped(&mut self) {
        self.over = None;
        self.pending = None;
        self.crossed = None;
    }

    /// A file drag reached one of our other webviews (a floating toolbar): whatever happens next
    /// happens there, so a pending miss is cancelled.
    fn toolbar_reached(&mut self) {
        self.pending = None;
        self.crossed = None;
    }

    /// A file drag left one of our other webviews without dropping there. If the pointer is back
    /// on the page soon after with no drop, the drag ended over the page (reported, not landed).
    fn toolbar_left(&mut self, now: Instant) {
        self.crossed = Some(now);
    }

    /// Ordinary pointer input on one of our other webviews: no drag is in progress, so a drag that
    /// crossed it ended there (refused or cancelled) and is not a miss on the page. True when a
    /// crossing was forgotten.
    fn toolbar_pointer(&mut self) -> bool {
        self.crossed.take().is_some()
    }

    /// Ordinary pointer input is back on the page; a miss (once) when a file drag left the page or
    /// crossed a toolbar a moment ago, which only happens when the drag ended here without a drop.
    fn pointer_returned(&mut self, now: Instant) -> Option<Miss> {
        let recent = |at: Instant| now.saturating_duration_since(at) <= RETURN_WINDOW;
        let left = self
            .pending
            .take()
            .is_some_and(|pending| recent(pending.at));
        let crossed = self.crossed.take().is_some_and(recent);
        if left {
            Some(Miss::EndedHere)
        } else if crossed {
            Some(Miss::CrossedToolbar)
        } else {
            None
        }
    }
}

#[cfg(target_os = "linux")]
mod gtk_side {
    use super::{Backend, DropWatch, Miss};
    use gtk::gdk;
    use std::{
        cell::RefCell,
        rc::{Rc, Weak},
        sync::OnceLock,
        time::Instant,
    };

    /// One document webview's watch and how it reports a miss.
    pub(super) struct Document {
        pub(super) watch: RefCell<DropWatch<gdk::DragContext>>,
        pub(super) missed: Box<dyn Fn(&str)>,
    }

    thread_local! {
        /// Every document's watch, so a drag on another webview of ours can reach it. GTK
        /// signals all run on the main thread.
        static DOCUMENTS: RefCell<Vec<Weak<Document>>> = const { RefCell::new(Vec::new()) };
    }

    pub(super) fn register(document: &Rc<Document>) {
        DOCUMENTS.with(|documents| {
            let mut documents = documents.borrow_mut();
            documents.retain(|document| document.strong_count() > 0);
            documents.push(Rc::downgrade(document));
        });
    }

    /// Runs `action` on every live document. Collected first, so `action` may report a miss.
    pub(super) fn each_document(mut action: impl FnMut(&Document)) {
        let live: Vec<Rc<Document>> = DOCUMENTS.with(|documents| {
            let mut documents = documents.borrow_mut();
            documents.retain(|document| document.strong_count() > 0);
            documents.iter().filter_map(Weak::upgrade).collect()
        });
        for document in &live {
            action(document);
        }
    }

    pub(super) fn backend() -> Backend {
        use gtk::gdk::prelude::DisplayExtManual;
        if gdk::Display::default().is_some_and(|display| display.backend().is_wayland()) {
            Backend::Wayland
        } else {
            Backend::X11
        }
    }

    pub(super) fn trace_enabled() -> bool {
        static ENABLED: OnceLock<bool> = OnceLock::new();
        *ENABLED.get_or_init(|| matches!(std::env::var("CHEMDRAFT_DROP_TRACE").as_deref(), Ok("1")))
    }

    /// One trace line; all webviews share one time base so their lines can be compared.
    pub(super) fn trace(message: &str) {
        static STARTED: OnceLock<Instant> = OnceLock::new();
        if trace_enabled() {
            let started = *STARTED.get_or_init(Instant::now);
            eprintln!(
                "chemdraft-drop-trace: {}ms {message}",
                started.elapsed().as_millis()
            );
        }
    }

    pub(super) fn carries_files(context: &gdk::DragContext) -> bool {
        use gtk::prelude::*;
        let targets = context.list_targets();
        super::is_external_file_drag(
            context.drag_get_source_widget().is_some(),
            targets.iter().map(|target| target.name()),
        )
    }

    /// GTK sends `drag-leave` just ahead of `drag-drop`, while handling the drop event.
    pub(super) fn leave_is_for_drop() -> bool {
        gtk::current_event().is_some_and(|event| event.event_type() == gdk::EventType::DropStart)
    }

    pub(super) fn reason(miss: Miss) -> &'static str {
        match miss {
            Miss::EndedHere => "the drag ended before ChemDraft had accepted it",
            Miss::CrossedToolbar => "the drag crossed a toolbar and ended without a drop",
        }
    }
}

/// Installed on each document webview by the document-only ready hook in
/// `webview_recovery::plugin`.
#[cfg(target_os = "linux")]
pub(super) fn install<R: tauri::Runtime>(webview: tauri::Webview<R>) {
    use gtk::{gdk, glib, prelude::*};
    use gtk_side::{carries_files, trace, Document};
    use std::{
        cell::{Cell, RefCell},
        rc::Rc,
    };
    use tauri::Emitter;

    /// wry's `info` for `text/uri-list` (wry 0.55.1 `drag_drop.rs:79`).
    const WRY_URI_LIST_INFO: u32 = 2;
    /// Trace only: how often `selected_action` is sampled while an accepted drag hovers the page.
    const TRACE_POLL: Duration = Duration::from_millis(25);

    let trace_enabled = gtk_side::trace_enabled();
    let document = webview.clone();
    if let Err(error) = webview.with_webview(move |platform| {
        let view = platform.inner();
        let backend = gtk_side::backend();
        if trace_enabled {
            trace(&format!("signal=install view=document backend={backend:?}"));
        }
        let state = Rc::new(Document {
            watch: RefCell::new(DropWatch::<gdk::DragContext>::new(backend)),
            missed: Box::new(move |why: &str| {
                eprintln!(
                    "ChemDraft: a dragged file was not dropped on the document window ({why})"
                );
                if let Err(error) =
                    document.emit_to(document.label(), DOCUMENT_FILE_DROP_MISSED_EVENT, ())
                {
                    eprintln!("ChemDraft: could not report a missed file drop: {error}");
                }
            }),
        });
        gtk_side::register(&state);

        // Trace only (CHEMDRAFT_DROP_TRACE=1): samples `selected_action` every TRACE_POLL while an
        // accepted drag hovers the page and logs each change. Nothing is scheduled otherwise.
        // The timer holds only weak references: it stops once this view's handlers (its owner)
        // are gone, when a stop or a different drag starts a new generation, or when its drag is
        // finalized.
        struct TracePoll {
            generation: Cell<u64>,
            /// The drag being sampled, if any.
            drag: RefCell<Option<glib::WeakRef<gdk::DragContext>>>,
        }
        let poll = Rc::new(TracePoll {
            generation: Cell::new(0),
            drag: RefCell::new(None),
        });
        let start_poll = {
            let poll = poll.clone();
            move |context: &gdk::DragContext| {
                if !trace_enabled {
                    return;
                }
                let sampling = poll.drag.borrow().as_ref().and_then(|drag| drag.upgrade());
                if sampling.as_ref() == Some(context) {
                    return;
                }
                // A different drag (or none): any older timer sees the new generation and stops.
                let generation = poll.generation.get().wrapping_add(1);
                poll.generation.set(generation);
                *poll.drag.borrow_mut() = Some(context.downgrade());
                let owner = Rc::downgrade(&poll);
                let drag = context.downgrade();
                let mut last = context.selected_action();
                trace(&format!(
                    "signal=selected-poll start generation={generation} selected={last:?}"
                ));
                let _ = glib::timeout_add_local(TRACE_POLL, move || {
                    let Some(poll) = owner.upgrade() else {
                        return glib::ControlFlow::Break;
                    };
                    if poll.generation.get() != generation {
                        return glib::ControlFlow::Break;
                    }
                    let Some(context) = drag.upgrade() else {
                        *poll.drag.borrow_mut() = None;
                        trace(&format!(
                            "signal=selected-poll stop on=drag-finalized generation={generation}"
                        ));
                        return glib::ControlFlow::Break;
                    };
                    let selected = context.selected_action();
                    if selected != last {
                        trace(&format!(
                            "signal=selected-poll selected={selected:?} was={last:?}"
                        ));
                        last = selected;
                    }
                    glib::ControlFlow::Continue
                });
            }
        };
        let stop_poll = Rc::new(move |why: &str| {
            if poll.drag.borrow_mut().take().is_some() {
                let generation = poll.generation.get().wrapping_add(1);
                poll.generation.set(generation);
                trace(&format!(
                    "signal=selected-poll stop on={why} generation={generation}"
                ));
            }
        });
        if trace_enabled {
            view.connect_destroy({
                let stop_poll = stop_poll.clone();
                move |_| stop_poll("destroy")
            });
        }

        // Connected after wry's handlers (attached when the view was built) and ahead of
        // WebKitGTK's own class handlers, which run last.
        view.connect_drag_motion({
            let state = state.clone();
            let start_poll = start_poll.clone();
            move |view, context, x, y, time| {
                // Read before our own drag_status, so a reset by someone else shows.
                let selected_before = trace_enabled.then(|| context.selected_action());
                let mut accepted = None;
                let mut status = "unchanged";
                if carries_files(context) {
                    let is_accepted = state.watch.borrow_mut().position(
                        context.clone(),
                        f64::from(x),
                        f64::from(y),
                        f64::from(view.allocated_width()),
                        f64::from(view.allocated_height()),
                        Instant::now(),
                    );
                    if is_accepted {
                        context.drag_status(gdk::DragAction::COPY, time);
                        status = "COPY";
                        start_poll(context);
                    }
                    accepted = Some(is_accepted);
                }
                if trace_enabled {
                    trace(&format!(
                        "signal=drag-motion position=({x},{y}) selected_before={selected_before:?} selected={:?} suggested={:?} actions={:?} status={status} accepted={accepted:?} return=false",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions()
                    ));
                }
                false
            }
        });
        view.connect_drag_data_received({
            let state = state.clone();
            move |_, context, x, y, data, info, time| {
                // Read before our own drag_status, as in drag-motion.
                let selected_before = trace_enabled.then(|| context.selected_action());
                let mut accepted = None;
                let mut status = "unchanged";
                // wry stored these paths one handler ago, so the drop this allows finds them.
                if info == WRY_URI_LIST_INFO && !data.uris().is_empty() && carries_files(context) {
                    let is_accepted = state.watch.borrow_mut().file_list(context);
                    if is_accepted {
                        context.drag_status(gdk::DragAction::COPY, time);
                        status = "COPY";
                        start_poll(context);
                    }
                    accepted = Some(is_accepted);
                }
                if trace_enabled {
                    trace(&format!(
                        "signal=drag-data-received position=({x},{y}) info={info} selected_before={selected_before:?} selected={:?} suggested={:?} actions={:?} status={status} accepted={accepted:?}",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions()
                    ));
                }
            }
        });
        view.connect_drag_leave({
            let state = state.clone();
            let stop_poll = stop_poll.clone();
            move |_, context, _| {
                let for_drop = gtk_side::leave_is_for_drop();
                stop_poll("drag-leave");
                let leave = state
                    .watch
                    .borrow_mut()
                    .leave(context, for_drop, Instant::now());
                if trace_enabled {
                    let pending = state
                        .watch
                        .borrow()
                        .pending
                        .map(|pending| (pending.token, pending.armed));
                    trace(&format!(
                        "signal=drag-leave for_drop={for_drop} selected={:?} suggested={:?} actions={:?} since_motion_ms={:?} timer={:?} pending={pending:?}",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions(),
                        leave.since_motion.map(|gap| gap.as_millis()),
                        leave.timer
                    ));
                }
                if let Some(token) = leave.timer {
                    let state = state.clone();
                    glib::timeout_add_local_once(SETTLE, move || {
                        let report = state.watch.borrow_mut().settle(token);
                        if trace_enabled {
                            trace(&format!(
                                "signal=drop-watch-settle token={token} report={report}"
                            ));
                        }
                        if report {
                            (state.missed)("the drag ended over the page without a drop");
                        }
                    });
                }
            }
        });
        // Runs only when wry declined the drop (it returns true when it takes one): no file list.
        view.connect_drag_drop({
            let state = state.clone();
            move |_, context, x, y, _| {
                stop_poll("drag-drop");
                let files = carries_files(context);
                if files {
                    state.watch.borrow_mut().dropped();
                }
                if trace_enabled {
                    trace(&format!(
                        "signal=drag-drop position=({x},{y}) selected={:?} suggested={:?} actions={:?} files={files} state=idle return=false",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions()
                    ));
                }
                if files {
                    (state.missed)("the drop arrived before its file list");
                }
                false
            }
        });
        let returned = Rc::new(move |signal: &str| {
            let miss = state.watch.borrow_mut().pointer_returned(Instant::now());
            if trace_enabled {
                trace(&format!("signal={signal} report={miss:?} state=idle"));
            }
            if let Some(miss) = miss {
                (state.missed)(gtk_side::reason(miss));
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

/// Installed on every other webview (the floating toolbars and other utility windows) by the
/// ready hook in `webview_recovery::plugin`. Only watches: it never answers or takes a drag.
#[cfg(target_os = "linux")]
pub(super) fn install_elsewhere<R: tauri::Runtime>(webview: tauri::Webview<R>) {
    use gtk::{glib, prelude::*};
    use gtk_side::{carries_files, trace};
    use std::rc::Rc;

    let trace_enabled = gtk_side::trace_enabled();
    let label = webview.label().to_owned();
    if let Err(error) = webview.with_webview(move |platform| {
        let view = platform.inner();
        view.connect_drag_motion({
            let label = label.clone();
            move |_, context, x, y, _| {
                let files = carries_files(context);
                if files {
                    gtk_side::each_document(|document| {
                        document.watch.borrow_mut().toolbar_reached();
                    });
                }
                if trace_enabled {
                    trace(&format!(
                        "signal=toolbar-drag-motion view={label} position=({x},{y}) files={files} return=false"
                    ));
                }
                false
            }
        });
        // Pointer events do not reach a webview during a drag, so ordinary input here means a file
        // drag that crossed this view ended (a refused release gives only drag-leave here).
        let pointer = {
            let label = label.clone();
            Rc::new(move |signal: &str| {
                let mut forgot = false;
                gtk_side::each_document(|document| {
                    forgot |= document.watch.borrow_mut().toolbar_pointer();
                });
                if trace_enabled && forgot {
                    trace(&format!(
                        "signal=toolbar-{signal} view={label} crossing=forgotten"
                    ));
                }
            })
        };
        view.connect_enter_notify_event({
            let pointer = pointer.clone();
            move |_, _| {
                pointer("enter-notify-event");
                glib::Propagation::Proceed
            }
        });
        view.connect_motion_notify_event(move |_, _| {
            pointer("motion-notify-event");
            glib::Propagation::Proceed
        });
        view.connect_drag_leave(move |_, context, _| {
            let for_drop = gtk_side::leave_is_for_drop();
            let files = carries_files(context);
            if files && !for_drop {
                let now = Instant::now();
                gtk_side::each_document(|document| {
                    document.watch.borrow_mut().toolbar_left(now);
                });
            }
            if trace_enabled {
                trace(&format!(
                    "signal=toolbar-drag-leave view={label} for_drop={for_drop} files={files}"
                ));
            }
        });
    }) {
        eprintln!("ChemDraft: could not watch file drags on a toolbar window: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{
        is_external_file_drag, Backend, DropWatch, Miss, AT_REST, DOCUMENT_FILE_DROP_MISSED_EVENT,
        RETURN_WINDOW, SETTLE,
    };
    use std::time::{Duration, Instant};

    fn ms(millis: u64) -> Duration {
        Duration::from_millis(millis)
    }

    fn x11() -> DropWatch<i32> {
        DropWatch::new(Backend::X11)
    }

    fn position(watch: &mut DropWatch<i32>, drag: i32, x: f64, y: f64, at: Instant) -> bool {
        watch.position(drag, x, y, 400.0, 300.0, at)
    }

    /// An accepted drag held still inside the page, left AT_REST after its last position.
    fn held_still_leave(watch: &mut DropWatch<i32>, drag: i32, start: Instant) -> Option<u64> {
        position(watch, drag, 200.0, 150.0, start);
        assert!(watch.file_list(&drag));
        watch.leave(&drag, false, start + AT_REST).timer
    }

    #[test]
    fn a_fast_drop_is_accepted_as_soon_as_the_file_list_is_here() {
        let now = Instant::now();
        let mut watch = x11();
        assert!(
            !position(&mut watch, 1, 200.0, 150.0, now),
            "no answer before the file list"
        );
        assert!(
            watch.file_list(&1),
            "accepted the moment wry holds the files, not after the page"
        );
        assert!(
            position(&mut watch, 1, 200.0, 150.0, now),
            "every later position is answered"
        );
        // The release right after: GTK's leave for the drop is not a miss.
        assert_eq!(watch.leave(&1, true, now).timer, None);
        assert_eq!(watch.pointer_returned(now + ms(10)), None);
    }

    #[test]
    fn a_drag_is_accepted_only_while_it_is_over_the_page() {
        let now = Instant::now();
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, now);
        let _ = watch.leave(&1, false, now);
        assert!(
            !watch.file_list(&1),
            "a file list that arrives after the drag left is not answered"
        );
        assert!(
            !position(&mut watch, 2, 200.0, 150.0, now),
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
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, start);
        let _ = watch.leave(&1, false, start);
        assert_eq!(
            watch.pointer_returned(start + ms(30)),
            Some(Miss::EndedHere)
        );
        assert_eq!(watch.pointer_returned(start + ms(40)), None, "said once");
        // The drag went elsewhere and the pointer came back later.
        position(&mut watch, 3, 200.0, 150.0, start);
        let _ = watch.leave(&3, false, start);
        assert_eq!(watch.pointer_returned(start + RETURN_WINDOW + ms(1)), None);
        // The drag left and came back: nothing is pending while it is over the page again.
        position(&mut watch, 4, 200.0, 150.0, start);
        let _ = watch.leave(&4, false, start);
        position(&mut watch, 5, 200.0, 150.0, start);
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
        // Another drag's leave is ignored.
        assert_eq!(watch.leave(&4, false, start).timer, None);
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
    }

    #[test]
    fn a_still_pointer_after_a_cancelled_drop_is_reported_by_the_timer() {
        let start = Instant::now();
        let mut watch = x11();
        let token = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        assert!(watch.settle(token));
        assert!(!watch.settle(token), "reported only once");
    }

    #[test]
    fn a_leave_into_a_window_on_top_while_moving_arms_no_timer() {
        let start = Instant::now();
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, start);
        assert!(watch.file_list(&1));
        position(&mut watch, 1, 204.0, 150.0, start + ms(16));
        // The pointer moved into the file manager above the page 14 ms after its last position.
        let leave = watch.leave(&1, false, start + ms(30));
        assert_eq!(leave.timer, None, "still moving: not a cancelled release");
        assert_eq!(leave.since_motion, Some(ms(14)));
        // Released there; the pointer never comes back, so nothing is said.
        assert!(!watch.settle(0));
        assert_eq!(watch.pointer_returned(start + RETURN_WINDOW + ms(31)), None);

        // Just under the threshold is still moving; at it, the pointer is at rest.
        position(&mut watch, 2, 200.0, 150.0, start);
        assert!(watch.file_list(&2));
        assert_eq!(watch.leave(&2, false, start + AT_REST - ms(1)).timer, None);
        assert!(held_still_leave(&mut watch, 3, start).is_some());
    }

    #[test]
    fn a_leave_before_the_drag_was_accepted_arms_no_timer() {
        let start = Instant::now();
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, start);
        assert_eq!(watch.leave(&1, false, start + AT_REST).timer, None);
        // Pointer return still reports it.
        assert_eq!(
            watch.pointer_returned(start + AT_REST + ms(20)),
            Some(Miss::EndedHere)
        );
    }

    #[test]
    fn native_wayland_arms_no_timer_and_reports_on_pointer_return() {
        let start = Instant::now();
        let mut watch = DropWatch::new(Backend::Wayland);
        position(&mut watch, 1, 200.0, 150.0, start);
        assert!(watch.file_list(&1));
        let leave = watch.leave(&1, false, start + ms(500));
        assert_eq!(leave.timer, None, "no settle timer on native Wayland");
        assert_eq!(leave.since_motion, Some(ms(500)));
        assert_eq!(
            watch.pointer_returned(start + ms(520)),
            Some(Miss::EndedHere)
        );
        assert_eq!(watch.pointer_returned(start + ms(530)), None, "said once");

        // Dragged into a window on top and released there: no pointer return, no report.
        position(&mut watch, 2, 200.0, 150.0, start);
        assert!(watch.file_list(&2));
        assert_eq!(watch.leave(&2, false, start + ms(10)).timer, None);
        assert_eq!(
            watch.pointer_returned(start + ms(10) + RETURN_WINDOW + ms(1)),
            None
        );
    }

    #[test]
    fn reaching_a_toolbar_cancels_a_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        let token = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        watch.toolbar_reached();
        assert!(!watch.settle(token), "the timer stays quiet");
        assert_eq!(watch.pointer_returned(start + AT_REST + ms(30)), None);

        // A moving leave's pointer-return report is cancelled the same way.
        position(&mut watch, 2, 200.0, 150.0, start);
        let _ = watch.leave(&2, false, start + ms(5));
        watch.toolbar_reached();
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
    }

    #[test]
    fn a_toolbar_crossing_that_ends_over_the_page_is_reported_once() {
        for backend in [Backend::X11, Backend::Wayland] {
            let start = Instant::now();
            let mut watch = DropWatch::new(backend);
            position(&mut watch, 1, 200.0, 150.0, start);
            assert!(watch.file_list(&1));
            // A fast pass onto a floating toolbar above the page and off it again.
            assert_eq!(watch.leave(&1, false, start + ms(10)).timer, None);
            watch.toolbar_reached();
            watch.toolbar_left(start + ms(40));
            // Released over the page before it saw a position; the pointer is back.
            assert_eq!(
                watch.pointer_returned(start + ms(90)),
                Some(Miss::CrossedToolbar),
                "{backend:?}"
            );
            assert_eq!(watch.pointer_returned(start + ms(95)), None, "said once");
        }
    }

    #[test]
    fn a_toolbar_crossing_is_not_reported_after_a_drop_or_a_position_or_late() {
        let start = Instant::now();
        let mut watch = x11();
        // Back on the page: the ordinary watch takes over.
        watch.toolbar_left(start);
        position(&mut watch, 1, 200.0, 150.0, start + ms(20));
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
        // Dropped on the page.
        watch.toolbar_left(start);
        watch.dropped();
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
        // Released somewhere else, and the pointer came back much later.
        watch.toolbar_left(start);
        assert_eq!(watch.pointer_returned(start + RETURN_WINDOW + ms(1)), None);
        // Reached another toolbar.
        watch.toolbar_left(start);
        watch.toolbar_reached();
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
    }

    #[test]
    fn pointer_input_on_a_toolbar_forgets_its_crossing() {
        let start = Instant::now();
        let mut watch = x11();
        // A release refused on the toolbar gives it only drag-leave; then the pointer moves there
        // and on to the page within the return window.
        watch.toolbar_left(start);
        assert!(watch.toolbar_pointer(), "the crossing is forgotten");
        assert!(!watch.toolbar_pointer(), "only once");
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
        // Without that toolbar input the same return is a miss.
        watch.toolbar_left(start);
        assert_eq!(
            watch.pointer_returned(start + ms(30)),
            Some(Miss::CrossedToolbar)
        );
    }

    #[test]
    fn a_drop_leave_forgets_a_toolbar_crossing() {
        let start = Instant::now();
        let mut watch = x11();
        // wry may take the drop before our drag-drop handler runs, so only the leave is seen.
        watch.toolbar_left(start);
        assert_eq!(watch.leave(&1, true, start + ms(10)).timer, None);
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
    }

    #[test]
    fn pointer_return_reports_once_and_the_timer_then_stays_quiet() {
        let start = Instant::now();
        let mut watch = x11();
        let token = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        assert_eq!(
            watch.pointer_returned(start + AT_REST + ms(30)),
            Some(Miss::EndedHere)
        );
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + AT_REST + SETTLE), None);
    }

    #[test]
    fn a_re_entry_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        let token = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        position(&mut watch, 1, 210.0, 150.0, start + AT_REST + ms(5));
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + AT_REST + SETTLE), None);
    }

    #[test]
    fn a_real_drop_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        let token = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        watch.dropped();
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + AT_REST + ms(30)), None);

        let token = held_still_leave(&mut watch, 2, start).expect("interior leave at rest");
        assert_eq!(watch.leave(&2, true, start + AT_REST).timer, None);
        assert!(!watch.settle(token));
    }

    #[test]
    fn a_drag_leaving_by_an_edge_is_not_reported() {
        let start = Instant::now();
        let rest = start + AT_REST;
        let mut watch = x11();
        position(&mut watch, 1, 10.0, 150.0, start);
        assert!(watch.file_list(&1));
        assert_eq!(watch.leave(&1, false, rest).timer, None);
        assert!(!watch.settle(0));

        // The sampled point is inside, but a 100 px step makes a fast pass likely.
        position(&mut watch, 2, 200.0, 150.0, start);
        position(&mut watch, 2, 100.0, 150.0, start);
        assert!(watch.file_list(&2));
        assert_eq!(watch.leave(&2, false, rest).timer, None);
        assert!(!watch.settle(1));

        let token = held_still_leave(&mut watch, 3, start).expect("interior leave at rest");
        assert!(watch.settle(token));
    }

    #[test]
    fn a_stale_timer_token_is_ignored() {
        let start = Instant::now();
        let mut watch = x11();
        let first = held_still_leave(&mut watch, 1, start).expect("interior leave at rest");
        position(&mut watch, 2, 200.0, 150.0, start + AT_REST);
        assert!(!watch.settle(first));

        assert!(watch.file_list(&2));
        let second = watch
            .leave(&2, false, start + AT_REST * 2)
            .timer
            .expect("interior leave at rest");
        assert_ne!(first, second);
        assert!(!watch.settle(first));
        assert!(watch.settle(second));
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
