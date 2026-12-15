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
//! WebKitGTK answers every position it sees itself, a moment later and with no action, which made
//! the source refuse a held release. Once a drag is accepted, our `drag-motion` handler returns
//! true so WebKit's handler (connected after ours) no longer sees positions, and a keeper puts COPY
//! back within [`KEEP_PERIOD`] whenever an answer already in flight undoes it.
//!
//! A drag that leaves the page into a window on top of it (a file manager, or one of ChemDraft's
//! floating toolbars) is not a miss. A drag ended over the page when ordinary pointer input reaches
//! the page after its last position, before its leave or within [`RETURN_WINDOW`] after it; pointer
//! events do not reach the page while a drag is in progress. On X11/XWayland a settle timer also
//! reports an interior leave of a drag that was never accepted (it could not have been dropped) and
//! left within [`UNACCEPTED_WINDOW`] of its last position, and of an accepted drag whose answer was
//! not COPY at the leave (that release was refused); an accepted drag that still held COPY and left
//! with no pointer input moved out. Before a drag is accepted the page normally gets only one
//! position (KWin sends the next one only after an answer); it is usually, not always, where and
//! when the drag entered (on the VM one came about 500 ms after the pointer reached the page). A
//! never-accepted drag that leaves later than that window is reported by pointer input alone: the
//! window decides only whether the timer may speak, not where the drag went. Native Wayland has no
//! timer.
//! A file drag that reaches one of our other webviews cancels a pending miss, and one that crossed
//! such a webview and then ended over the page with no drop is reported when the pointer comes
//! back (it is not made to land). Ordinary pointer input on such a webview means the drag ended
//! there, so it forgets the crossing.

use std::time::{Duration, Instant};

/// Sent to the document window when a file drag ended over it without a drop.
pub(crate) const DOCUMENT_FILE_DROP_MISSED_EVENT: &str = "chemdraft://document-file-drop-missed";

/// Pointer events do not reach the page during a drag, so ordinary pointer input this soon after a
/// file drag left the page means the drag ended here.
const RETURN_WINDOW: Duration = Duration::from_millis(400);
/// Matches the pointer-return window, giving prompt feedback without a separate timing policy.
const SETTLE: Duration = RETURN_WINDOW;
/// On X11, a never-accepted drag that leaves the page this soon after the last position delivered
/// to it arms the settle timer. On the VM such misses left 2-127 ms after it. The four false
/// statuses seen there left 600-1920 ms after their only position (three into another window, one
/// by a page edge); but a drag released over the page with a slow file list also left that late,
/// and pointer input reported all nine counted tries in which the page saw the drag. So this
/// decides only whether the timer may speak, not where the drag went.
const UNACCEPTED_WINDOW: Duration = Duration::from_millis(400);
/// GTK logical pixels. A fast pass also gets twice its last motion step as margin.
const EDGE_MARGIN: f64 = 24.0;
/// How often the keeper checks the answer while an accepted drag is over the page. On the VM,
/// WebKit's answer of no action undid our COPY 25 ms and 40 ms after it was sent; checking every
/// 5 ms puts COPY back at most 5 ms (plus one turn of the main loop) after such an answer, the
/// only gap in which a release can still meet no action.
const KEEP_PERIOD: Duration = Duration::from_millis(5);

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
    /// Native Wayland (`CHEMDRAFT_NATIVE_WAYLAND=1`): no settle timer, pointer input only.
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

/// The file drag over the page.
struct Over<D> {
    drag: D,
    /// wry holds its file list and we answer COPY.
    accepted: bool,
    /// Its last sampled position.
    last: Option<Step>,
    /// Ordinary pointer input on the page since `last`: the drag has ended here.
    pointer: Option<Instant>,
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
    /// The drag ended over the page without a drop.
    EndedHere,
    /// The drag crossed one of our other webviews, then the pointer came back with no drop.
    CrossedToolbar,
}

/// What a `drag-leave` decided.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Leave {
    /// Report this miss now (pointer input reached the page before the leave).
    report: Option<Miss>,
    /// Arm a settle timer for this generation.
    timer: Option<u64>,
    /// Time from the drag's last position on the page to this leave.
    since_motion: Option<Duration>,
    /// Pointer input on the page had been remembered for this drag.
    pointer: bool,
}

/// What the COPY keeper does on one tick.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Keep {
    /// The drag is no longer the accepted one over the page.
    Stop,
    /// The answer is still COPY.
    Hold,
    /// Something else answered; send COPY again.
    Resend,
}

/// The file drag over the page; `D` identifies a drag (its `gdk::DragContext` on Linux).
struct DropWatch<D> {
    backend: Backend,
    over: Option<Over<D>>,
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
            Some(over) if over.drag == drag => (over.accepted, over.last),
            _ => (false, None),
        };
        let length = previous.map_or(0.0, |last| (x - last.x).hypot(y - last.y));
        self.over = Some(Over {
            drag,
            accepted,
            last: Some(Step {
                x,
                y,
                width,
                height,
                length,
                at: now,
            }),
            pointer: None,
        });
        self.pending = None;
        self.crossed = None;
        accepted
    }

    /// wry now holds `drag`'s file list; true when that drag is still over the page (accept it).
    fn file_list(&mut self, drag: &D) -> bool {
        match &mut self.over {
            Some(over) if over.drag == *drag => {
                over.accepted = true;
                self.pending = None;
                true
            }
            _ => false,
        }
    }

    /// The keeper's decision for `drag`, whose current answer is COPY when `copy`.
    fn keep(&self, drag: &D, copy: bool) -> Keep {
        match &self.over {
            Some(over) if over.drag == *drag && over.accepted => {
                if copy {
                    Keep::Hold
                } else {
                    Keep::Resend
                }
            }
            _ => Keep::Stop,
        }
    }

    /// `for_drop`: GTK sends `drag-leave` just ahead of `drag-drop`; that leave is not a miss, and
    /// it ends any toolbar crossing too (wry may take the drop before our `drag-drop` handler runs).
    /// `copy`: the answer at the leave was still COPY. A drag that pointer input showed had ended
    /// here is reported at once. Otherwise X11 arms a timer for an interior leave of a drag that
    /// was accepted but no longer answered COPY, or that was never accepted and left within
    /// [`UNACCEPTED_WINDOW`] of its last position; any other leave waits for the pointer to come
    /// back. `since_motion` is the time since the last position delivered to the page; before a
    /// drag is accepted that is normally its only position, usually but not always where and when
    /// it entered. Accepted cost: a never-accepted drag released over the page later than that
    /// window with no pointer input within [`RETURN_WINDOW`] of the leave (seen with a second mouse
    /// button held) is reported by nothing.
    fn leave(&mut self, drag: &D, for_drop: bool, copy: bool, now: Instant) -> Leave {
        let current = self.over.as_ref().is_some_and(|over| over.drag == *drag);
        let over = if current { self.over.take() } else { None };
        let since_motion = over
            .as_ref()
            .and_then(|over| over.last)
            .map(|last| now.saturating_duration_since(last.at));
        let pointer = over.as_ref().is_some_and(|over| over.pointer.is_some());
        let mut leave = Leave {
            report: None,
            timer: None,
            since_motion,
            pointer,
        };
        if for_drop {
            self.pending = None;
            self.crossed = None;
            return leave;
        }
        let Some(over) = over else {
            return leave;
        };
        self.pending = None;
        if pointer {
            self.crossed = None;
            leave.report = Some(Miss::EndedHere);
            return leave;
        }
        let token = self.next_token;
        self.next_token = self.next_token.wrapping_add(1);
        let interior = over.last.is_some_and(|last| {
            let edge = last
                .x
                .min(last.y)
                .min(last.width - last.x)
                .min(last.height - last.y);
            edge > EDGE_MARGIN.max(2.0 * last.length)
        });
        let armed = self.backend == Backend::X11
            && interior
            && if over.accepted {
                !copy
            } else {
                since_motion.is_some_and(|gap| gap < UNACCEPTED_WINDOW)
            };
        self.pending = Some(Pending {
            token,
            at: now,
            armed,
        });
        leave.timer = armed.then_some(token);
        leave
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

    /// A drop started, so neither an old timer nor pointer input may report a miss.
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
        if let Some(over) = &mut self.over {
            over.pointer = None;
        }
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

    /// Ordinary pointer input on the page. While a drag is over the page it is remembered and
    /// reported at that drag's leave. Otherwise a miss (once) when a file drag left the page or
    /// crossed a toolbar a moment ago, which only happens when the drag ended here without a drop.
    fn pointer_returned(&mut self, now: Instant) -> Option<Miss> {
        if let Some(over) = &mut self.over {
            over.pointer.get_or_insert(now);
            return None;
        }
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

    /// Pointer input on the page is remembered for the drag over it.
    fn pointer_remembered(&self) -> bool {
        self.over
            .as_ref()
            .is_some_and(|over| over.pointer.is_some())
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
            Miss::EndedHere => "the drag ended over the page without a drop",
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

        // Keeps COPY as the answer while an accepted drag is over the page: every KEEP_PERIOD it
        // sends COPY again if something else (WebKit's late answer) changed it. One timer at a
        // time. It holds only weak references: it stops once this view's handlers (its owner) or
        // the document are gone, when a stop or a different drag starts a new generation, when its
        // drag is finalized, or when the watch no longer holds that drag accepted over the page.
        // Under CHEMDRAFT_DROP_TRACE=1 it also logs every change of the answer it sees.
        struct Keeper {
            generation: Cell<u64>,
            /// The drag being kept, if any.
            drag: RefCell<Option<glib::WeakRef<gdk::DragContext>>>,
            /// The time of the drag's last answered event (X11's `drag_status` does not use it).
            time: Cell<u32>,
        }
        let keeper = Rc::new(Keeper {
            generation: Cell::new(0),
            drag: RefCell::new(None),
            time: Cell::new(0),
        });
        let start_keeper = {
            let keeper = keeper.clone();
            let document = Rc::downgrade(&state);
            move |context: &gdk::DragContext, time: u32| {
                keeper.time.set(time);
                let keeping = keeper.drag.borrow().as_ref().and_then(|drag| drag.upgrade());
                if keeping.as_ref() == Some(context) {
                    return;
                }
                // A different drag (or none): any older timer sees the new generation and stops.
                let generation = keeper.generation.get().wrapping_add(1);
                keeper.generation.set(generation);
                *keeper.drag.borrow_mut() = Some(context.downgrade());
                let owner = Rc::downgrade(&keeper);
                let document = document.clone();
                let drag = context.downgrade();
                let mut last = context.selected_action();
                if trace_enabled {
                    trace(&format!(
                        "signal=keep-copy start generation={generation} selected={last:?}"
                    ));
                }
                let _ = glib::timeout_add_local(KEEP_PERIOD, move || {
                    let Some(keeper) = owner.upgrade() else {
                        return glib::ControlFlow::Break;
                    };
                    if keeper.generation.get() != generation {
                        return glib::ControlFlow::Break;
                    }
                    let finish = |why: &str| {
                        *keeper.drag.borrow_mut() = None;
                        if trace_enabled {
                            trace(&format!(
                                "signal=keep-copy stop on={why} generation={generation}"
                            ));
                        }
                        glib::ControlFlow::Break
                    };
                    let Some(context) = drag.upgrade() else {
                        return finish("drag-finalized");
                    };
                    let Some(document) = document.upgrade() else {
                        return finish("document-gone");
                    };
                    let selected = context.selected_action();
                    if trace_enabled && selected != last {
                        trace(&format!(
                            "signal=selected-poll selected={selected:?} was={last:?}"
                        ));
                    }
                    last = selected;
                    let decision = document
                        .watch
                        .borrow()
                        .keep(&context, selected == gdk::DragAction::COPY);
                    match decision {
                        Keep::Stop => finish("not-over-page"),
                        Keep::Hold => glib::ControlFlow::Continue,
                        Keep::Resend => {
                            context.drag_status(gdk::DragAction::COPY, keeper.time.get());
                            last = context.selected_action();
                            if trace_enabled {
                                trace(&format!(
                                    "signal=keep-copy resend selected_before={selected:?} selected={last:?}"
                                ));
                            }
                            glib::ControlFlow::Continue
                        }
                    }
                });
            }
        };
        let stop_keeper = Rc::new(move |why: &str| {
            if keeper.drag.borrow_mut().take().is_some() {
                let generation = keeper.generation.get().wrapping_add(1);
                keeper.generation.set(generation);
                if trace_enabled {
                    trace(&format!(
                        "signal=keep-copy stop on={why} generation={generation}"
                    ));
                }
            }
        });
        view.connect_destroy({
            let stop_keeper = stop_keeper.clone();
            move |_| stop_keeper("destroy")
        });

        // Connected after wry's handlers (attached when the view was built) and ahead of
        // WebKitGTK's (connected after the class handler). drag-motion stops at the first handler
        // that returns true, so once a drag is accepted WebKit no longer sees its positions and
        // cannot answer them with no action; before that it must, since it requests the file list.
        view.connect_drag_motion({
            let state = state.clone();
            let start_keeper = start_keeper.clone();
            move |view, context, x, y, time| {
                // Read before our own drag_status, so a reset by someone else shows.
                let selected_before = trace_enabled.then(|| context.selected_action());
                let mut accepted = None;
                let mut status = "unchanged";
                let mut handled = false;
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
                        // Every position needs an answer, and WebKit's will not come.
                        context.drag_status(gdk::DragAction::COPY, time);
                        status = "COPY";
                        start_keeper(context, time);
                        handled = true;
                    }
                    accepted = Some(is_accepted);
                }
                if trace_enabled {
                    trace(&format!(
                        "signal=drag-motion position=({x},{y}) selected_before={selected_before:?} selected={:?} suggested={:?} actions={:?} status={status} accepted={accepted:?} return={handled}",
                        context.selected_action(),
                        context.suggested_action(),
                        context.actions()
                    ));
                }
                handled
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
                        start_keeper(context, time);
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
            let stop_keeper = stop_keeper.clone();
            move |_, context, _| {
                let for_drop = gtk_side::leave_is_for_drop();
                // The last answer the keeper left in place.
                let kept = context.selected_action();
                stop_keeper("drag-leave");
                let leave = state.watch.borrow_mut().leave(
                    context,
                    for_drop,
                    kept == gdk::DragAction::COPY,
                    Instant::now(),
                );
                if trace_enabled {
                    let pending = state
                        .watch
                        .borrow()
                        .pending
                        .map(|pending| (pending.token, pending.armed));
                    trace(&format!(
                        "signal=drag-leave for_drop={for_drop} kept={kept:?} pointer={} report={:?} suggested={:?} actions={:?} since_motion_ms={:?} timer={:?} pending={pending:?}",
                        leave.pointer,
                        leave.report,
                        context.suggested_action(),
                        context.actions(),
                        leave.since_motion.map(|gap| gap.as_millis()),
                        leave.timer
                    ));
                }
                if let Some(miss) = leave.report {
                    (state.missed)(gtk_side::reason(miss));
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
                stop_keeper("drag-drop");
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
        // Pointer input does not reach the page during a drag: while one is over the page this
        // means it ended here (reported at its leave), otherwise it may follow a drag's leave.
        let returned = Rc::new(move |signal: &str| {
            let (miss, remembered) = {
                let mut watch = state.watch.borrow_mut();
                let miss = watch.pointer_returned(Instant::now());
                (miss, watch.pointer_remembered())
            };
            if trace_enabled {
                trace(&format!(
                    "signal={signal} report={miss:?} remembered={remembered}"
                ));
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
        is_external_file_drag, Backend, DropWatch, Keep, Miss, DOCUMENT_FILE_DROP_MISSED_EVENT,
        KEEP_PERIOD, RETURN_WINDOW, SETTLE, UNACCEPTED_WINDOW,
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

    /// A drag over the middle of the page at `start`, accepted when `accepted`.
    fn over_page(watch: &mut DropWatch<i32>, drag: i32, accepted: bool, start: Instant) {
        position(watch, drag, 200.0, 150.0, start);
        if accepted {
            assert!(watch.file_list(&drag));
        }
    }

    /// No settle timer reports, and pointer input long after `at` says nothing.
    fn reports_nothing_later(watch: &mut DropWatch<i32>, at: Instant) {
        for token in 0..8 {
            assert!(!watch.settle(token), "token {token}");
        }
        assert_eq!(watch.pointer_returned(at + RETURN_WINDOW + ms(1)), None);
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
        let leave = watch.leave(&1, true, true, now);
        assert_eq!((leave.report, leave.timer), (None, None));
        assert_eq!(watch.pointer_returned(now + ms(10)), None);
    }

    #[test]
    fn a_fast_drop_before_acceptance_is_not_a_miss_either() {
        let now = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, now);
        let leave = watch.leave(&1, true, false, now + ms(9));
        assert_eq!((leave.report, leave.timer), (None, None));
        reports_nothing_later(&mut watch, now + ms(9));
    }

    #[test]
    fn a_drag_is_accepted_only_while_it_is_over_the_page() {
        let now = Instant::now();
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, now);
        let _ = watch.leave(&1, false, false, now);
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
    fn the_keeper_resends_copy_only_for_the_accepted_drag_over_the_page() {
        let start = Instant::now();
        let mut watch = x11();
        assert_eq!(watch.keep(&1, false), Keep::Stop, "no drag");
        over_page(&mut watch, 1, false, start);
        assert_eq!(watch.keep(&1, false), Keep::Stop, "not accepted yet");
        assert!(watch.file_list(&1));
        assert_eq!(watch.keep(&1, true), Keep::Hold, "COPY still holds");
        assert_eq!(watch.keep(&1, false), Keep::Resend, "undone: send it again");
        assert_eq!(watch.keep(&2, false), Keep::Stop, "another drag");
        // A new drag replaces it: the old drag's keeper stops.
        over_page(&mut watch, 2, false, start);
        assert_eq!(watch.keep(&1, false), Keep::Stop);
        assert!(watch.file_list(&2));
        let _ = watch.leave(&2, false, true, start + ms(10));
        assert_eq!(watch.keep(&2, false), Keep::Stop, "left the page");
        over_page(&mut watch, 3, true, start);
        watch.dropped();
        assert_eq!(watch.keep(&3, false), Keep::Stop, "dropped");
    }

    #[test]
    fn the_keeper_checks_well_inside_the_reset_seen_on_the_vm() {
        // WebKit undid COPY 25 ms after it was sent (40 ms in another trace).
        assert!(KEEP_PERIOD * 4 <= ms(25), "{KEEP_PERIOD:?}");
    }

    #[test]
    fn pointer_input_just_before_the_leave_reports_once_at_the_leave() {
        for (accepted, copy) in [(true, true), (true, false), (false, false)] {
            let start = Instant::now();
            let mut watch = x11();
            over_page(&mut watch, 1, accepted, start);
            // The release over the page: the pointer's enter-notify 1 ms ahead of the leave.
            assert_eq!(watch.pointer_returned(start + ms(250)), None, "not yet");
            assert!(watch.pointer_remembered());
            let leave = watch.leave(&1, false, copy, start + ms(251));
            assert_eq!(leave.report, Some(Miss::EndedHere), "{accepted} {copy}");
            assert_eq!(leave.timer, None, "already reported: no timer");
            assert!(leave.pointer);
            assert_eq!(watch.pointer_returned(start + ms(260)), None, "said once");
            reports_nothing_later(&mut watch, start + ms(251));
        }
    }

    #[test]
    fn an_unaccepted_interior_leave_is_reported_by_the_timer() {
        // The silent miss: one position, no file list yet, a leave 9 ms later, no pointer input.
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let leave = watch.leave(&1, false, false, start + ms(9));
        assert_eq!(leave.report, None);
        assert!(!leave.pointer);
        let token = leave
            .timer
            .expect("armed: it left soon after its only position");
        assert!(watch.settle(token));
        assert!(!watch.settle(token), "reported only once");
        assert_eq!(watch.pointer_returned(start + ms(500)), None);

        // Pointer input after the leave reports sooner; the timer then stays quiet.
        over_page(&mut watch, 2, false, start);
        let token = watch
            .leave(&2, false, false, start + ms(9))
            .timer
            .expect("armed");
        assert_eq!(
            watch.pointer_returned(start + ms(30)),
            Some(Miss::EndedHere)
        );
        assert!(!watch.settle(token));
    }

    #[test]
    fn an_accepted_drag_that_held_copy_reports_nothing_without_pointer_input() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        let leave = watch.leave(&1, false, true, start + ms(300));
        assert_eq!((leave.report, leave.timer), (None, None));
        assert_eq!(leave.since_motion, Some(ms(300)));
        reports_nothing_later(&mut watch, start + ms(300));
    }

    #[test]
    fn an_accepted_drag_moved_into_another_window_is_never_reported() {
        // Into a file manager on top of the page, released there: interior, COPY held, no pointer
        // input on the page.
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        position(&mut watch, 1, 204.0, 150.0, start + ms(120));
        let leave = watch.leave(&1, false, true, start + ms(246));
        assert_eq!((leave.report, leave.timer), (None, None));
        reports_nothing_later(&mut watch, start + ms(246));
        // Nor when the next drag comes and goes by an edge.
        position(&mut watch, 2, 10.0, 150.0, start + ms(2000));
        let leave = watch.leave(&2, false, false, start + ms(2010));
        assert_eq!((leave.report, leave.timer), (None, None));
        reports_nothing_later(&mut watch, start + ms(2010));
    }

    #[test]
    fn an_accepted_drag_left_with_no_action_is_reported_once() {
        // The keeper could not hold COPY: that release would have been refused.
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        let leave = watch.leave(&1, false, false, start + ms(250));
        assert_eq!(leave.report, None);
        let token = leave.timer.expect("armed");
        assert!(watch.settle(token));
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + ms(300)), None, "said once");
    }

    #[test]
    fn a_later_position_forgets_remembered_pointer_input() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5)), None);
        position(&mut watch, 1, 210.0, 150.0, start + ms(10));
        assert!(!watch.pointer_remembered());
        let leave = watch.leave(&1, false, true, start + ms(20));
        assert_eq!(
            (leave.report, leave.timer, leave.pointer),
            (None, None, false)
        );
        reports_nothing_later(&mut watch, start + ms(20));
    }

    #[test]
    fn a_drop_after_remembered_pointer_input_is_not_a_miss() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5)), None);
        let leave = watch.leave(&1, true, true, start + ms(6));
        assert_eq!((leave.report, leave.timer), (None, None));
        assert!(leave.pointer);
        reports_nothing_later(&mut watch, start + ms(6));
    }

    #[test]
    fn a_drag_that_ends_over_the_page_without_a_drop_is_noticed_once() {
        let start = Instant::now();
        let mut watch = x11();
        position(&mut watch, 1, 200.0, 150.0, start);
        let _ = watch.leave(&1, false, false, start);
        assert_eq!(
            watch.pointer_returned(start + ms(30)),
            Some(Miss::EndedHere)
        );
        assert_eq!(watch.pointer_returned(start + ms(40)), None, "said once");
        // The drag went elsewhere and the pointer came back later.
        position(&mut watch, 3, 200.0, 150.0, start);
        let _ = watch.leave(&3, false, true, start);
        assert_eq!(watch.pointer_returned(start + RETURN_WINDOW + ms(1)), None);
        // The drag left and came back: nothing is pending while it is over the page again.
        position(&mut watch, 4, 200.0, 150.0, start);
        let _ = watch.leave(&4, false, false, start);
        position(&mut watch, 5, 200.0, 150.0, start);
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
        // Another drag's leave is ignored, and so is the remembered input of drag 5.
        let leave = watch.leave(&4, false, false, start);
        assert_eq!((leave.report, leave.timer), (None, None));
    }

    #[test]
    fn an_unaccepted_leave_arms_only_within_the_window_after_entering() {
        assert_eq!(UNACCEPTED_WINDOW, ms(400));
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let leave = watch.leave(&1, false, false, start + ms(399));
        assert_eq!(leave.since_motion, Some(ms(399)));
        let token = leave.timer.expect("399 ms after its only position: armed");
        assert!(watch.settle(token));

        over_page(&mut watch, 2, false, start);
        let leave = watch.leave(&2, false, false, start + ms(400));
        assert_eq!(leave.since_motion, Some(ms(400)));
        assert_eq!(
            leave.timer, None,
            "400 ms after its only position: not armed"
        );
        assert_eq!(
            watch.pointer_returned(start + ms(401)),
            Some(Miss::EndedHere),
            "still pending for pointer input"
        );
    }

    #[test]
    fn a_late_unaccepted_leave_is_reported_once_by_pointer_input_after_it() {
        // As seen on the VM: one position, never accepted, left 600-1920 ms later. Some went into
        // another window (false statuses before), and some were released over the page.
        for late in [600, 887, 1920] {
            let start = Instant::now();
            let mut watch = x11();
            over_page(&mut watch, 1, false, start);
            let leave_at = start + ms(late);
            let leave = watch.leave(&1, false, false, leave_at);
            assert_eq!((leave.report, leave.timer), (None, None), "{late}");
            // Released over the page: pointer input 1 ms after the leave.
            assert_eq!(
                watch.pointer_returned(leave_at + ms(1)),
                Some(Miss::EndedHere),
                "{late}"
            );
            assert_eq!(watch.pointer_returned(leave_at + ms(2)), None, "said once");
            reports_nothing_later(&mut watch, leave_at);
        }
    }

    #[test]
    fn a_late_unaccepted_leave_after_pointer_input_is_reported_at_the_leave() {
        for late in [600, 887, 1920] {
            let start = Instant::now();
            let mut watch = x11();
            over_page(&mut watch, 1, false, start);
            let leave_at = start + ms(late);
            assert_eq!(watch.pointer_returned(leave_at - ms(6)), None, "not yet");
            let leave = watch.leave(&1, false, false, leave_at);
            assert_eq!(
                (leave.report, leave.timer),
                (Some(Miss::EndedHere), None),
                "{late}"
            );
            assert_eq!(watch.pointer_returned(leave_at + ms(1)), None, "said once");
            reports_nothing_later(&mut watch, leave_at);
        }
    }

    #[test]
    fn a_late_unaccepted_leave_is_reported_by_pointer_input_up_to_the_return_window() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let leave_at = start + ms(600);
        let leave = watch.leave(&1, false, false, leave_at);
        assert_eq!((leave.report, leave.timer), (None, None), "no timer armed");
        assert_eq!(
            watch.pointer_returned(leave_at + RETURN_WINDOW),
            Some(Miss::EndedHere)
        );

        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let leave = watch.leave(&1, false, false, leave_at);
        assert_eq!((leave.report, leave.timer), (None, None), "no timer armed");
        assert_eq!(
            watch.pointer_returned(leave_at + RETURN_WINDOW + ms(1)),
            None
        );
    }

    #[test]
    fn a_late_unaccepted_leave_with_no_pointer_input_reports_nothing() {
        // Went into another window, or (the accepted cost) released over the page with no pointer
        // input within RETURN_WINDOW, as seen with a second button held.
        for late in [600, 887, 1920] {
            let start = Instant::now();
            let mut watch = x11();
            over_page(&mut watch, 1, false, start);
            let leave_at = start + ms(late);
            let leave = watch.leave(&1, false, false, leave_at);
            assert_eq!((leave.report, leave.timer), (None, None), "{late}");
            reports_nothing_later(&mut watch, leave_at);
        }
    }

    #[test]
    fn an_accepted_drag_left_late_with_no_action_still_arms() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        let leave = watch.leave(&1, false, false, start + ms(2000));
        assert_eq!(leave.since_motion, Some(ms(2000)));
        let token = leave
            .timer
            .expect("accepted without COPY: armed at any time");
        assert!(watch.settle(token));
        assert!(!watch.settle(token));
    }

    #[test]
    fn an_unaccepted_leave_soon_after_a_second_position_arms() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        assert!(!position(&mut watch, 1, 204.0, 150.0, start + ms(500)));
        let leave = watch.leave(&1, false, false, start + ms(520));
        assert_eq!(leave.since_motion, Some(ms(20)));
        let token = leave.timer.expect("20 ms after its last position: armed");
        assert!(watch.settle(token));
    }

    #[test]
    fn native_wayland_arms_no_timer_for_an_unaccepted_leave_early_or_late() {
        for at in [9, 399, 600, 1920] {
            let start = Instant::now();
            let mut watch = DropWatch::new(Backend::Wayland);
            over_page(&mut watch, 1, false, start);
            let leave_at = start + ms(at);
            assert_eq!(watch.leave(&1, false, false, leave_at).timer, None, "{at}");
            assert_eq!(
                watch.pointer_returned(leave_at + ms(1)),
                Some(Miss::EndedHere),
                "{at}"
            );
        }
    }

    #[test]
    fn native_wayland_arms_no_timer_and_reports_on_pointer_input() {
        let start = Instant::now();
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, true, start);
        let leave = watch.leave(&1, false, false, start + ms(500));
        assert_eq!(leave.timer, None, "no settle timer on native Wayland");
        assert_eq!(leave.since_motion, Some(ms(500)));
        assert_eq!(
            watch.pointer_returned(start + ms(520)),
            Some(Miss::EndedHere)
        );
        assert_eq!(watch.pointer_returned(start + ms(530)), None, "said once");

        // Not even for a drag that was never accepted.
        over_page(&mut watch, 2, false, start);
        assert_eq!(watch.leave(&2, false, false, start + ms(9)).timer, None);
        assert_eq!(
            watch.pointer_returned(start + ms(9) + RETURN_WINDOW + ms(1)),
            None
        );

        // Pointer input before the leave reports at the leave, as on X11.
        over_page(&mut watch, 3, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5)), None);
        let leave = watch.leave(&3, false, true, start + ms(6));
        assert_eq!((leave.report, leave.timer), (Some(Miss::EndedHere), None));
    }

    #[test]
    fn reaching_a_toolbar_cancels_a_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let token = watch
            .leave(&1, false, false, start + ms(9))
            .timer
            .expect("interior leave before acceptance");
        watch.toolbar_reached();
        assert!(!watch.settle(token), "the timer stays quiet");
        assert_eq!(watch.pointer_returned(start + ms(30)), None);

        // Accepted with no action at the leave: cancelled the same way.
        over_page(&mut watch, 2, true, start);
        let token = watch
            .leave(&2, false, false, start + ms(9))
            .timer
            .expect("no action at the leave");
        watch.toolbar_reached();
        assert!(!watch.settle(token));

        // A leave waiting for pointer input is cancelled the same way.
        over_page(&mut watch, 3, true, start);
        let _ = watch.leave(&3, false, true, start + ms(5));
        watch.toolbar_reached();
        assert_eq!(watch.pointer_returned(start + ms(30)), None);

        // And so is remembered pointer input.
        over_page(&mut watch, 4, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5)), None);
        watch.toolbar_reached();
        let leave = watch.leave(&4, false, true, start + ms(6));
        assert_eq!((leave.report, leave.timer), (None, None));
    }

    #[test]
    fn a_toolbar_crossing_that_ends_over_the_page_is_reported_once() {
        for backend in [Backend::X11, Backend::Wayland] {
            let start = Instant::now();
            let mut watch = DropWatch::new(backend);
            over_page(&mut watch, 1, true, start);
            // A fast pass onto a floating toolbar above the page and off it again.
            assert_eq!(watch.leave(&1, false, true, start + ms(10)).timer, None);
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
        assert_eq!(watch.leave(&1, true, true, start + ms(10)).timer, None);
        assert_eq!(watch.pointer_returned(start + ms(30)), None);
    }

    #[test]
    fn a_re_entry_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let token = watch
            .leave(&1, false, false, start + ms(9))
            .timer
            .expect("armed");
        position(&mut watch, 1, 210.0, 150.0, start + ms(50));
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + ms(9) + SETTLE), None);
    }

    #[test]
    fn a_real_drop_cancels_the_pending_miss() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let token = watch
            .leave(&1, false, false, start + ms(9))
            .timer
            .expect("armed");
        watch.dropped();
        assert!(!watch.settle(token));
        assert_eq!(watch.pointer_returned(start + ms(30)), None);

        over_page(&mut watch, 2, true, start);
        let token = watch
            .leave(&2, false, false, start + ms(9))
            .timer
            .expect("armed");
        assert_eq!(watch.leave(&2, true, true, start + ms(10)).timer, None);
        assert!(!watch.settle(token));
    }

    #[test]
    fn a_drag_leaving_by_an_edge_is_not_reported() {
        for accepted in [false, true] {
            let start = Instant::now();
            let leave_at = start + ms(9);
            let mut watch = x11();
            position(&mut watch, 1, 10.0, 150.0, start);
            if accepted {
                assert!(watch.file_list(&1));
            }
            assert_eq!(watch.leave(&1, false, false, leave_at).timer, None);
            reports_nothing_later(&mut watch, leave_at);

            // The sampled point is inside, but a 100 px step makes a fast pass likely.
            position(&mut watch, 2, 200.0, 150.0, start);
            position(&mut watch, 2, 100.0, 150.0, start);
            if accepted {
                assert!(watch.file_list(&2));
            }
            assert_eq!(watch.leave(&2, false, false, leave_at).timer, None);
            reports_nothing_later(&mut watch, leave_at);
        }
    }

    #[test]
    fn a_stale_timer_token_is_ignored() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let first = watch
            .leave(&1, false, false, start + ms(9))
            .timer
            .expect("armed");
        position(&mut watch, 2, 200.0, 150.0, start + ms(20));
        assert!(!watch.settle(first));

        let second = watch
            .leave(&2, false, false, start + ms(30))
            .timer
            .expect("armed");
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
