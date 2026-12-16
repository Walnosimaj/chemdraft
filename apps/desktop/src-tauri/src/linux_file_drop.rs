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
//! floating toolbars) is not a miss. Ordinary pointer input reaching the page after a drag's last
//! position, before its leave or within [`RETURN_WINDOW`] after it is treated as a miss; pointer
//! events do not reach the page while a drag is in progress. Nothing identifies the drag in that
//! input, so eligibility is only a time test. On native Wayland, pass-through also lets a pending
//! leave or toolbar crossing recorded while the drag was being watched report at any age.
//! On X11/XWayland a settle timer also reports an interior leave of a drag that was never accepted
//! (it could not have been dropped) and left within [`UNACCEPTED_WINDOW`] of its last position, and
//! of an accepted drag whose answer was not COPY at the leave (that release was refused); an
//! accepted drag that still held COPY and left with no pointer input moved out. Before a drag is
//! accepted the page normally gets only one position (KWin sends the next one only after an
//! answer); it is usually, not always, where and when the drag entered (on the VM one came about
//! 500 ms after the pointer reached the page). A never-accepted drag that leaves later than that
//! window is reported by pointer input alone: the window decides only whether the timer may speak,
//! not where the drag went. Native Wayland has no missed-drop settle timer.
//! A file drag that reaches one of our other webviews cancels a pending miss, and one that crossed
//! such a webview and then ended over the page with no drop is reported when the pointer comes
//! back. Ordinary pointer input on such a webview means the drag ended there, so it forgets the
//! crossing. On native Wayland the four palette kinds become input-transparent only while an
//! external file drag has pass-through on, so the page keeps its accepted drag and a fast crossing
//! can land. A state-owned timer restores their input shapes after the destination has been absent
//! for [`PASS_THROUGH_ABSENCE`] or no qualifying file motion has arrived for
//! [`PASS_THROUGH_INACTIVITY`], even if every drag, pointer and focus signal is lost. Only the
//! inactivity restore retains late-report eligibility, and only for records made while pass-through
//! was on. After that restore the drag may have gone elsewhere, so later records use
//! [`RETURN_WINDOW`]. Observed absence, a drop, pointer input or document destruction ends that
//! eligibility too.

#[cfg(target_os = "linux")]
use std::io::Write as _;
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
/// While native-Wayland palettes are input-transparent, poll the drag destination this often.
const PASS_THROUGH_PERIOD: Duration = Duration::from_millis(50);
/// With pass-through on, toolbars are not drag destinations. A destination absent this long means
/// the drag is outside ChemDraft; its first motion back reopens pass-through and ends late-report
/// eligibility.
const PASS_THROUGH_ABSENCE: Duration = Duration::from_millis(150);
/// Restore even if a compositor abandons the offer without clearing GDK's destination. Every
/// qualifying file motion restarts this limit, including one received while pass-through is on.
/// This restore alone keeps late-report eligibility for records made no later than it, until the
/// next motion or definite ending.
const PASS_THROUGH_INACTIVITY: Duration = Duration::from_millis(3000);

/// Process-wide because a drag can cross palettes belonging to different document windows.
#[derive(Default)]
struct PassThrough {
    on: bool,
    generation: u64,
    /// When this pass-through opened. Inactivity retains it for late reporting; other closes
    /// clear it.
    opened_at: Option<Instant>,
    /// When inactivity stopped watching the drag; later records get only the return window.
    restored_at: Option<Instant>,
    no_destination_since: Option<Instant>,
    last_motion: Option<Instant>,
    polls: u64,
    last_poll: Option<Instant>,
    max_poll_gap: Duration,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum PassThroughTick {
    Hold,
    Restore(u64, &'static str),
    Stop,
}

impl PassThrough {
    /// A file position on the page or a palette opens pass-through once on native Wayland. Every
    /// later qualifying position restarts both restore clocks without changing the generation.
    fn file_motion(&mut self, backend: Backend, files: bool, now: Instant) -> Option<u64> {
        if backend != Backend::Wayland || !files {
            return None;
        }
        self.last_motion = Some(now);
        self.no_destination_since = None;
        if self.on {
            return Some(self.generation);
        }
        self.on = true;
        self.opened_at = Some(now);
        self.restored_at = None;
        self.polls = 0;
        self.last_poll = None;
        self.max_poll_gap = Duration::ZERO;
        self.generation = self.generation.wrapping_add(1);
        Some(self.generation)
    }

    /// A non-drop leave is often only a crossing into another window; the timer owns that ending.
    fn leave(&mut self, for_drop: bool) -> Option<u64> {
        if for_drop {
            self.close()
        } else {
            None
        }
    }

    fn restore(&mut self) -> u64 {
        self.on = false;
        self.no_destination_since = None;
        self.last_motion = None;
        self.generation = self.generation.wrapping_add(1);
        self.generation
    }

    /// Any definite ending restores immediately and ends late reporting, including after an
    /// inactivity restore. Advancing a live generation stops its old timer.
    fn close(&mut self) -> Option<u64> {
        self.opened_at = None;
        self.restored_at = None;
        if !self.on {
            return None;
        }
        Some(self.restore())
    }

    /// The start of this unfinished pass-through, retained only across an inactivity restore.
    fn late_since(&self) -> Option<Instant> {
        self.opened_at
    }

    /// Records from pass-through opening through an inactivity restore may report at any age.
    fn late_window(&self) -> Option<(Instant, Option<Instant>)> {
        self.late_since()
            .map(|opened_at| (opened_at, self.restored_at))
    }

    /// Poll diagnostics only: no restore or reporting decision reads these values.
    fn poll_stats(&self, now: Instant) -> (u64, Duration) {
        let close_gap = self
            .last_poll
            .or(self.opened_at)
            .map_or(Duration::ZERO, |at| now.saturating_duration_since(at));
        (self.polls, self.max_poll_gap.max(close_gap))
    }

    /// `destination` is whether GDK still has a mapped, live ChemDraft drag destination. No leave,
    /// pointer or focus signal is needed: absence restores independently of the reporting window,
    /// and inactivity restores even when GDK retains a stale destination.
    fn tick(&mut self, generation: u64, destination: bool, now: Instant) -> PassThroughTick {
        if !self.on || generation != self.generation {
            return PassThroughTick::Stop;
        }
        let previous_poll = self.last_poll.or(self.opened_at);
        if let Some(previous) = previous_poll {
            self.max_poll_gap = self
                .max_poll_gap
                .max(now.saturating_duration_since(previous));
        }
        self.last_poll = Some(now);
        self.polls = self.polls.saturating_add(1);
        if self
            .last_motion
            .is_some_and(|last| now.saturating_duration_since(last) >= PASS_THROUGH_INACTIVITY)
        {
            self.restored_at = Some(now);
            return PassThroughTick::Restore(self.restore(), "inactivity");
        }
        if destination {
            self.no_destination_since = None;
            return PassThroughTick::Hold;
        }
        let since = *self.no_destination_since.get_or_insert(now);
        if now.saturating_duration_since(since) < PASS_THROUGH_ABSENCE {
            return PassThroughTick::Hold;
        }
        let _ = self.close();
        PassThroughTick::Restore(self.generation, "destination-absent")
    }

    fn new_window_pass_through(&self) -> bool {
        self.on
    }
}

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

#[derive(Clone, Copy)]
struct Crossing {
    kind: CrossedWindow,
    at: Instant,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum CrossedWindow {
    Toolbar,
    Other,
}

fn crossed_window(label: &str) -> CrossedWindow {
    if is_pass_through_label(label) {
        CrossedWindow::Toolbar
    } else {
        CrossedWindow::Other
    }
}

fn is_pass_through_label(label: &str) -> bool {
    crate::PALETTE_LABEL_PREFIXES
        .iter()
        .any(|prefix| label.starts_with(prefix))
}

fn miss_reason(miss: Miss) -> &'static str {
    match miss {
        Miss::EndedHere => "the drag ended over the page without a drop",
        Miss::CrossedWindow(CrossedWindow::Toolbar) => {
            "the drag crossed a toolbar and ended without a drop"
        }
        Miss::CrossedWindow(CrossedWindow::Other) => {
            "the drag crossed another ChemDraft window and ended without a drop"
        }
    }
}

/// Why a miss was reported.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Miss {
    /// The drag ended over the page without a drop.
    EndedHere,
    /// The drag crossed one of our other webviews, then the pointer came back with no drop.
    CrossedWindow(CrossedWindow),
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
    crossed: Option<Crossing>,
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
    /// it entered. Accepted cost on X11: a never-accepted drag released over the page later than
    /// that window with no pointer input within [`RETURN_WINDOW`] of the leave (seen with a second
    /// mouse button held) is reported by nothing. Native Wayland has its pass-through extension.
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
    fn toolbar_left(&mut self, kind: CrossedWindow, now: Instant) {
        self.crossed = Some(Crossing { kind, at: now });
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
    /// A record made during native-Wayland pass-through remains eligible at any age, including
    /// after its inactivity restore. Later records use the return window, as do other-window
    /// crossings.
    fn pointer_returned(
        &mut self,
        now: Instant,
        late_window: Option<(Instant, Option<Instant>)>,
    ) -> Option<Miss> {
        if let Some(over) = &mut self.over {
            over.pointer.get_or_insert(now);
            return None;
        }
        let recent = |at: Instant| now.saturating_duration_since(at) <= RETURN_WINDOW;
        let late = |at: Instant| {
            late_window.is_some_and(|(opened_at, restored_at)| {
                at >= opened_at && restored_at.is_none_or(|restored_at| at <= restored_at)
            })
        };
        let left = self
            .pending
            .take()
            .is_some_and(|pending| recent(pending.at) || late(pending.at));
        let crossed = self.crossed.take().filter(|crossing| {
            recent(crossing.at) || (crossing.kind == CrossedWindow::Toolbar && late(crossing.at))
        });
        if left {
            Some(Miss::EndedHere)
        } else {
            crossed.map(|crossing| Miss::CrossedWindow(crossing.kind))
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
    use super::{Backend, DropWatch, PassThrough, PassThroughTick, PASS_THROUGH_PERIOD};
    use gtk::{gdk, glib, prelude::*};
    use std::io::Write as _;
    use std::{
        cell::{Cell, RefCell},
        rc::{Rc, Weak},
        sync::OnceLock,
        time::{Duration, Instant},
    };

    /// One document webview's watch and how it reports a miss.
    pub(super) struct Document {
        pub(super) watch: RefCell<DropWatch<gdk::DragContext>>,
        pub(super) missed: Box<dyn Fn(&str)>,
    }

    #[derive(Clone, Copy)]
    struct PaintRequest {
        on: bool,
        generation: u64,
        reason: &'static str,
        requested: Instant,
    }

    struct Palette {
        label: String,
        window: glib::WeakRef<gtk::Window>,
        paint: Cell<Option<PaintRequest>>,
    }

    impl Palette {
        fn apply(&self, on: bool, generation: u64, reason: &'static str) {
            let Some(window) = self.window.upgrade() else {
                return;
            };
            self.paint.set(Some(PaintRequest {
                on,
                generation,
                reason,
                requested: Instant::now(),
            }));
            if on {
                let empty = gtk::cairo::Region::create();
                window.input_shape_combine_region(Some(&empty));
            } else {
                window.input_shape_combine_region(None);
            }
            // Wayland sends the stored input region from end-paint, on this window's next commit.
            window.queue_draw();
        }

        fn painted(self: &Rc<Self>) {
            if let Some(request) = self.paint.take() {
                trace(&format!(
                    "signal=palette-painted view={} pass_through={} reason={} generation={} request_to_paint_ms={}",
                    self.label,
                    request.on,
                    request.reason,
                    request.generation,
                    request.requested.elapsed().as_millis()
                ));
            }
        }
    }

    thread_local! {
        /// Every document's watch, so a drag on another webview of ours can reach it. GTK
        /// signals all run on the main thread.
        static DOCUMENTS: RefCell<Vec<Weak<Document>>> = const { RefCell::new(Vec::new()) };
        static PALETTES: RefCell<Vec<Rc<Palette>>> = const { RefCell::new(Vec::new()) };
        static PASS_THROUGH: RefCell<PassThrough> = const {
            RefCell::new(PassThrough {
                on: false,
                generation: 0,
                opened_at: None,
                restored_at: None,
                no_destination_since: None,
                last_motion: None,
                polls: 0,
                last_poll: None,
                max_poll_gap: Duration::ZERO,
            })
        };
        static PASS_THROUGH_DRAG: RefCell<Option<glib::WeakRef<gdk::DragContext>>> =
            const { RefCell::new(None) };
    }

    fn apply_palettes(on: bool, generation: u64, reason: &'static str) {
        let palettes: Vec<Rc<Palette>> = PALETTES.with(|registered| {
            let mut registered = registered.borrow_mut();
            registered.retain(|palette| palette.window.upgrade().is_some());
            registered.clone()
        });
        // No registry or state RefCell is borrowed across these GTK calls.
        for palette in palettes {
            palette.apply(on, generation, reason);
        }
    }

    fn finish_close(generation: u64, reason: &'static str, polls: u64, max_poll_gap: Duration) {
        PASS_THROUGH_DRAG.with(|drag| *drag.borrow_mut() = None);
        trace(&format!(
            "signal=pass-through off reason={reason} generation={generation} polls={polls} max_poll_gap_ms={}",
            max_poll_gap.as_millis()
        ));
        apply_palettes(false, generation, reason);
    }

    pub(super) fn late_window() -> Option<(Instant, Option<Instant>)> {
        PASS_THROUGH.with(|state| state.borrow().late_window())
    }

    pub(super) fn close(reason: &'static str) {
        let now = Instant::now();
        let (generation, polls, max_poll_gap) = PASS_THROUGH.with(|state| {
            let mut state = state.borrow_mut();
            let (polls, max_poll_gap) = state.poll_stats(now);
            (state.close(), polls, max_poll_gap)
        });
        if let Some(generation) = generation {
            finish_close(generation, reason, polls, max_poll_gap);
        }
    }

    pub(super) fn leave(for_drop: bool) {
        let now = Instant::now();
        let (generation, polls, max_poll_gap) = PASS_THROUGH.with(|state| {
            let mut state = state.borrow_mut();
            let (polls, max_poll_gap) = state.poll_stats(now);
            (state.leave(for_drop), polls, max_poll_gap)
        });
        if let Some(generation) = generation {
            finish_close(generation, "drop-leave", polls, max_poll_gap);
        }
    }

    pub(super) fn open(
        context: &gdk::DragContext,
        backend: Backend,
        files: bool,
        reason: &'static str,
    ) {
        let (generation, already_on) = PASS_THROUGH.with(|state| {
            let mut state = state.borrow_mut();
            let already_on = state.new_window_pass_through();
            let generation = state.file_motion(backend, files, Instant::now());
            (generation, already_on)
        });
        let Some(generation) = generation else {
            return;
        };
        // A motion while already on refreshes the tracked context and both clocks, but does not
        // repaint palettes, advance the generation or add another timer.
        PASS_THROUGH_DRAG.with(|drag| *drag.borrow_mut() = Some(context.downgrade()));
        if already_on {
            return;
        }
        trace(&format!(
            "signal=pass-through on reason={reason} generation={generation}"
        ));
        apply_palettes(true, generation, reason);
        let _ = glib::timeout_add_local(PASS_THROUGH_PERIOD, move || {
            let context = PASS_THROUGH_DRAG
                .with(|drag| drag.borrow().as_ref().and_then(|drag| drag.upgrade()));
            let destination = context.as_ref().is_some_and(|context| {
                use glib::translate::ToGlibPtr;
                let context_ptr: *mut gdk::ffi::GdkDragContext = context.to_glib_none().0;
                // gtk-rs 0.18 wraps this getter as non-optional from_glib_none, but GDK clears
                // dest_window to null at every drag leave; calling that wrapper could panic here.
                // A destroyed or unmapped destination cannot receive the drag either.
                unsafe {
                    let dest = gdk::ffi::gdk_drag_context_get_dest_window(context_ptr);
                    !dest.is_null()
                        && gdk::ffi::gdk_window_is_destroyed(dest) == 0
                        && gdk::ffi::gdk_window_is_visible(dest) != 0
                }
            });
            let now = Instant::now();
            let (decision, polls, max_poll_gap) = PASS_THROUGH.with(|state| {
                let mut state = state.borrow_mut();
                let decision = state.tick(generation, destination, now);
                let (polls, max_poll_gap) = state.poll_stats(now);
                (decision, polls, max_poll_gap)
            });
            match decision {
                PassThroughTick::Hold => glib::ControlFlow::Continue,
                PassThroughTick::Restore(generation, reason) => {
                    finish_close(generation, reason, polls, max_poll_gap);
                    glib::ControlFlow::Break
                }
                PassThroughTick::Stop => glib::ControlFlow::Break,
            }
        });
    }

    pub(super) fn register_palette(window: &gtk::Window, label: &str) {
        if backend() != Backend::Wayland || !super::is_pass_through_label(label) {
            return;
        }
        let already_registered = PALETTES.with(|registered| {
            let mut registered = registered.borrow_mut();
            registered.retain(|palette| palette.window.upgrade().is_some());
            registered.iter().any(|palette| palette.label == label)
        });
        if already_registered {
            return;
        }
        let palette = Rc::new(Palette {
            label: label.to_owned(),
            window: window.downgrade(),
            paint: Cell::new(None),
        });
        window.connect_draw({
            let palette = Rc::downgrade(&palette);
            move |_, _| {
                if let Some(palette) = palette.upgrade() {
                    palette.painted();
                }
                glib::Propagation::Proceed
            }
        });
        PALETTES.with(|registered| registered.borrow_mut().push(palette.clone()));
        let (on, generation) = PASS_THROUGH.with(|state| {
            let state = state.borrow();
            (state.new_window_pass_through(), state.generation)
        });
        if on {
            palette.apply(true, generation, "register-while-on");
        }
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
            let _ = writeln!(
                std::io::stderr(),
                "chemdraft-drop-trace: {}ms {message}",
                started.elapsed().as_millis()
            );
        }
    }

    pub(super) fn carries_files(context: &gdk::DragContext) -> bool {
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
                let _ = writeln!(
                    std::io::stderr(),
                    "ChemDraft: a dragged file was not dropped on the document window ({why})"
                );
                if let Err(error) =
                    document.emit_to(document.label(), DOCUMENT_FILE_DROP_MISSED_EVENT, ())
                {
                    let _ = writeln!(
                        std::io::stderr(),
                        "ChemDraft: could not report a missed file drop: {error}"
                    );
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
            move |_| {
                stop_keeper("destroy");
                gtk_side::close("document-destroy");
            }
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
                    // Switch on before the acceptance fast path can return true to WebKitGTK.
                    gtk_side::open(context, backend, true, "page-motion");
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
                gtk_side::leave(for_drop);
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
                    (state.missed)(miss_reason(miss));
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
                gtk_side::close("drag-drop");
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
            let late_window = gtk_side::late_window();
            gtk_side::close("page-pointer");
            let (miss, remembered) = {
                let mut watch = state.watch.borrow_mut();
                let miss = watch.pointer_returned(Instant::now(), late_window);
                (miss, watch.pointer_remembered())
            };
            if trace_enabled {
                trace(&format!(
                    "signal={signal} report={miss:?} remembered={remembered}"
                ));
            }
            if let Some(miss) = miss {
                (state.missed)(miss_reason(miss));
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
        let _ = writeln!(
            std::io::stderr(),
            "ChemDraft: could not watch file drags on the document window: {error}"
        );
    }
}

/// Installed on every other webview (the floating palettes and other utility windows) by the
/// ready hook in `webview_recovery::plugin`. It never answers or takes a drag. Only the four
/// palette kinds become input-transparent; panels, dialogs and preferences stay opaque.
#[cfg(target_os = "linux")]
pub(super) fn install_elsewhere<R: tauri::Runtime>(webview: tauri::Webview<R>) {
    use gtk::{glib, prelude::*};
    use gtk_side::{carries_files, trace};
    use std::rc::Rc;

    let trace_enabled = gtk_side::trace_enabled();
    let label = webview.label().to_owned();
    if let Err(error) = webview.with_webview(move |platform| {
        let view = platform.inner();
        let backend = gtk_side::backend();
        let palette = is_pass_through_label(&label);
        let window_kind = if palette { "toolbar" } else { "other-window" };
        if palette {
            if let Some(window) = view
                .toplevel()
                .and_then(|widget| widget.downcast::<gtk::Window>().ok())
            {
                gtk_side::register_palette(&window, &label);
            }
        }
        view.connect_drag_motion({
            let label = label.clone();
            move |_, context, x, y, _| {
                let files = carries_files(context);
                if files {
                    if palette {
                        gtk_side::open(context, backend, true, "palette-motion");
                    }
                    gtk_side::each_document(|document| {
                        document.watch.borrow_mut().toolbar_reached();
                    });
                }
                if trace_enabled {
                    trace(&format!(
                        "signal={window_kind}-drag-motion view={label} position=({x},{y}) files={files} return=false"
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
                gtk_side::close(if palette {
                    "palette-pointer"
                } else {
                    "other-window-pointer"
                });
                let mut forgot = false;
                gtk_side::each_document(|document| {
                    forgot |= document.watch.borrow_mut().toolbar_pointer();
                });
                if trace_enabled && forgot {
                    trace(&format!(
                        "signal={window_kind}-{signal} view={label} crossing=forgotten"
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
                let kind = crossed_window(&label);
                gtk_side::each_document(|document| {
                    document.watch.borrow_mut().toolbar_left(kind, now);
                });
            }
            if trace_enabled {
                trace(&format!(
                    "signal={window_kind}-drag-leave view={label} for_drop={for_drop} files={files}"
                ));
            }
        });
    }) {
        let _ = writeln!(
            std::io::stderr(),
            "ChemDraft: could not watch file drags on another ChemDraft window: {error}"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::{
        crossed_window, is_external_file_drag, is_pass_through_label, miss_reason, Backend,
        CrossedWindow, DropWatch, Keep, Miss, PassThrough, PassThroughTick,
        DOCUMENT_FILE_DROP_MISSED_EVENT, KEEP_PERIOD, PASS_THROUGH_ABSENCE,
        PASS_THROUGH_INACTIVITY, PASS_THROUGH_PERIOD, RETURN_WINDOW, SETTLE, UNACCEPTED_WINDOW,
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
        assert_eq!(
            watch.pointer_returned(at + RETURN_WINDOW + ms(1), None),
            None
        );
    }

    fn open_pass_through_at(at: Instant) -> (PassThrough, u64) {
        let mut state = PassThrough::default();
        let generation = state
            .file_motion(Backend::Wayland, true, at)
            .unwrap_or_default();
        assert_ne!(generation, 0);
        (state, generation)
    }

    fn open_pass_through() -> (PassThrough, u64) {
        open_pass_through_at(Instant::now())
    }

    fn page_pointer(
        watch: &mut DropWatch<i32>,
        state: &mut PassThrough,
        now: Instant,
    ) -> Option<Miss> {
        let late_window = state.late_window();
        let _ = state.close();
        watch.pointer_returned(now, late_window)
    }

    fn tick_with_null_destination_and_no_signals(
        state: &mut PassThrough,
        generation: u64,
        start: Instant,
    ) {
        assert_eq!(
            state.tick(generation, false, start + PASS_THROUGH_PERIOD),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, false, start + PASS_THROUGH_ABSENCE),
            PassThroughTick::Hold
        );
        let restored = state.tick(
            generation,
            false,
            start + PASS_THROUGH_PERIOD + PASS_THROUGH_ABSENCE,
        );
        assert!(matches!(restored, PassThroughTick::Restore(..)));
        assert!(!state.new_window_pass_through());
        assert_eq!(
            state.tick(
                generation,
                false,
                start + PASS_THROUGH_PERIOD + PASS_THROUGH_ABSENCE + ms(50)
            ),
            PassThroughTick::Stop
        );
    }

    #[test]
    fn wayland_file_motion_opens_once_and_x11_never_opens() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert!(state.new_window_pass_through());
        assert_eq!(
            state.file_motion(Backend::Wayland, true, start + ms(10)),
            Some(generation),
            "a repeated motion refreshes without reopening"
        );
        assert_eq!(state.file_motion(Backend::X11, true, start + ms(20)), None);
        assert_eq!(
            state.file_motion(Backend::Wayland, false, start + ms(30)),
            None
        );

        let mut x11 = PassThrough::default();
        assert_eq!(x11.file_motion(Backend::X11, true, start), None);
        assert!(!x11.new_window_pass_through());
        assert_eq!(x11.file_motion(Backend::Wayland, false, start), None);
        assert!(!x11.new_window_pass_through());
        assert!(generation > 0);
    }

    #[test]
    fn non_drop_leave_does_not_close_pass_through() {
        let (mut state, _) = open_pass_through();
        assert_eq!(state.leave(false), None);
        assert!(state.new_window_pass_through());
    }

    #[test]
    fn drop_restores_once_and_the_second_leave_does_nothing() {
        let (mut state, generation) = open_pass_through();
        let restored = state.leave(true);
        assert!(restored.is_some());
        assert_ne!(restored, Some(generation));
        assert!(!state.new_window_pass_through());
        assert_eq!(state.close(), None);
        assert_eq!(state.leave(false), None);
        assert_eq!(state.leave(true), None);
    }

    #[test]
    fn refused_release_pointer_input_restores_exactly_once() {
        let (mut state, _) = open_pass_through();
        assert!(state.close().is_some());
        assert!(state.close().is_none());
        assert!(!state.new_window_pass_through());
    }

    #[test]
    fn a_new_destination_restarts_the_absence_clock() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.tick(generation, true, start), PassThroughTick::Hold);
        assert_eq!(
            state.tick(generation, false, start + ms(50)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, true, start + ms(100)),
            PassThroughTick::Hold,
            "a new destination restarts the absence window"
        );
        assert_eq!(
            state.tick(generation, false, start + ms(150)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, false, start + ms(299)),
            PassThroughTick::Hold
        );
        assert!(matches!(
            state.tick(generation, false, start + ms(300)),
            PassThroughTick::Restore(..)
        ));
    }

    #[test]
    fn destination_absence_restores_at_150_ms_and_less_does_not() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.tick(generation, false, start), PassThroughTick::Hold);
        assert_eq!(
            state.tick(generation, false, start + ms(149)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, false, start + ms(150)),
            PassThroughTick::Restore(generation + 1, "destination-absent")
        );
    }

    #[test]
    fn motion_inside_a_window_refreshes_without_closing_or_reopening() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(
            state.file_motion(Backend::Wayland, true, start + ms(100)),
            Some(generation)
        );
        assert!(state.new_window_pass_through());
        assert_eq!(
            state.tick(generation, true, start + ms(200)),
            PassThroughTick::Hold
        );
        assert!(state.new_window_pass_through());
    }

    #[test]
    fn stale_non_null_destination_restores_at_the_inactivity_limit() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        for elapsed in (0..3000).step_by(50) {
            assert_eq!(
                state.tick(generation, true, start + ms(elapsed)),
                PassThroughTick::Hold,
                "destination stayed non-null at {elapsed} ms"
            );
        }
        assert_eq!(
            state.tick(generation, true, start + PASS_THROUGH_INACTIVITY),
            PassThroughTick::Restore(generation + 1, "inactivity")
        );
        assert!(!state.new_window_pass_through());
    }

    #[test]
    fn motion_just_before_the_inactivity_limit_keeps_pass_through_on() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(
            state.file_motion(Backend::Wayland, true, start + ms(2999)),
            Some(generation)
        );
        assert_eq!(
            state.tick(generation, true, start + ms(3000)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, true, start + ms(5998)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, true, start + ms(5999)),
            PassThroughTick::Restore(generation + 1, "inactivity")
        );
    }

    #[test]
    fn motion_between_null_polls_restarts_the_absence_clock() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.tick(generation, false, start), PassThroughTick::Hold);
        assert_eq!(
            state.file_motion(Backend::Wayland, true, start + ms(100)),
            Some(generation),
            "the short return does not reopen or repaint"
        );
        assert_eq!(
            state.tick(generation, false, start + ms(150)),
            PassThroughTick::Hold,
            "the first null interval was forgotten"
        );
        assert_eq!(
            state.tick(generation, false, start + ms(299)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, false, start + ms(300)),
            PassThroughTick::Restore(generation + 1, "destination-absent"),
            "150 ms after the next null poll"
        );
    }

    #[test]
    fn motion_after_inactivity_restore_reopens_with_a_new_generation() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(
            state.tick(generation, true, start + ms(3000)),
            PassThroughTick::Restore(generation + 1, "inactivity")
        );
        assert_eq!(state.late_window(), Some((start, Some(start + ms(3000)))));
        let reopened = state.file_motion(Backend::Wayland, true, start + ms(3100));
        assert!(reopened.is_some_and(|next| next > generation + 1));
        assert!(state.new_window_pass_through());
        assert_eq!(state.late_window(), Some((start + ms(3100), None)));
        assert_eq!(
            state.tick(generation, true, start + ms(3150)),
            PassThroughTick::Stop
        );
    }

    #[test]
    fn stale_pass_through_generation_stops_its_timer() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        let _ = state.close();
        assert_eq!(state.tick(generation, true, start), PassThroughTick::Stop);
        let next = state.file_motion(Backend::Wayland, true, start + ms(10));
        assert!(next.is_some());
        assert_eq!(
            state.tick(
                generation,
                false,
                start + PASS_THROUGH_INACTIVITY + ms(1000)
            ),
            PassThroughTick::Stop
        );
        assert!(state.new_window_pass_through());
    }

    #[test]
    fn palette_registering_while_on_gets_the_open_state() {
        let (mut state, _) = open_pass_through();
        assert!(state.new_window_pass_through());
        let _ = state.close();
        assert!(!state.new_window_pass_through());
    }

    #[test]
    fn pass_through_labels_accept_only_the_four_palette_prefixes() {
        for label in [
            "toolset-core-art",
            "toolset-plugin-example",
            "toolset-user-custom",
            "toolset-popover-core-art",
        ] {
            assert!(is_pass_through_label(label), "{label}");
        }
        for label in [
            "toolset-tooltip",
            "toolset-popover",
            "main",
            "plugin-panel-example",
            "preferences",
        ] {
            assert!(!is_pass_through_label(label), "{label}");
        }
    }

    #[test]
    fn null_destination_with_no_further_signals_restores_within_absence_poll_bound() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.tick(generation, true, start), PassThroughTick::Hold);
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
        assert_eq!(PASS_THROUGH_PERIOD + PASS_THROUGH_ABSENCE, ms(200));
        assert_eq!(RETURN_WINDOW, ms(400), "reporting policy is unchanged");
    }

    #[test]
    fn drop_with_null_destination_and_no_drop_event_restores_through_absence_timer() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
    }

    #[test]
    fn esc_with_null_destination_restores_through_absence_timer_without_ending_signal() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.leave(false), None, "an ordinary leave is not enough");
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
    }

    #[test]
    fn source_program_death_with_null_destination_restores_through_absence_timer() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
    }

    #[test]
    fn source_program_death_with_stale_non_null_destination_restores_at_inactivity_limit() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(
            state.tick(generation, true, start + ms(2999)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, true, start + ms(3000)),
            PassThroughTick::Restore(generation + 1, "inactivity")
        );
    }

    #[test]
    fn leaving_for_another_program_with_null_destination_restores_through_absence_timer() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.leave(false), None);
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
    }

    #[test]
    fn losing_focus_with_null_destination_restores_through_absence_timer() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        tick_with_null_destination_and_no_signals(&mut state, generation, start);
    }

    #[test]
    fn document_destroy_restores_immediately() {
        let (mut state, _) = open_pass_through();
        assert!(state.late_since().is_some());
        assert!(state.close().is_some());
        assert!(!state.new_window_pass_through());
        assert_eq!(state.late_since(), None);
        assert_eq!(state.late_window(), None);
    }

    fn replay_recorded_silent_loss(with_polls: bool) {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        assert!(!position(&mut watch, 1, 200.0, 150.0, start));
        let leave = watch.leave(&1, false, false, start + ms(2));
        assert_eq!((leave.report, leave.timer), (None, None));
        if with_polls {
            for elapsed in (50..=2100).step_by(50) {
                assert_eq!(
                    state.tick(generation, true, start + ms(elapsed)),
                    PassThroughTick::Hold,
                    "destination stayed present at {elapsed} ms"
                );
            }
        }
        assert_eq!(state.late_since(), Some(start));
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(2144)),
            Some(Miss::EndedHere)
        );
        assert_eq!(state.late_since(), None);
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(2200)),
            None,
            "the recorded miss is reported once"
        );
    }

    #[test]
    fn recorded_silent_loss_reports_at_2144_ms_with_regular_live_polls() {
        replay_recorded_silent_loss(true);
    }

    #[test]
    fn recorded_silent_loss_reports_at_2144_ms_with_no_poll() {
        replay_recorded_silent_loss(false);
    }

    #[test]
    fn late_toolbar_crossing_reports_but_other_window_keeps_the_return_window() {
        let start = Instant::now();
        let (mut state, _) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        watch.toolbar_reached();
        watch.toolbar_left(CrossedWindow::Toolbar, start + ms(3));
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(2144)),
            Some(Miss::CrossedWindow(CrossedWindow::Toolbar))
        );
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2200)), None);

        let (mut state, _) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        watch.toolbar_left(CrossedWindow::Other, start + ms(2));
        assert!(state.late_since().is_some());
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2144)), None);
    }

    #[test]
    fn pass_through_alone_never_reports_a_miss() {
        let start = Instant::now();
        let (mut state, _) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(5000)), None);
    }

    #[test]
    fn inactivity_restore_retains_late_reporting_until_page_input() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        assert_eq!(
            state.tick(generation, true, start + PASS_THROUGH_INACTIVITY),
            PassThroughTick::Restore(generation + 1, "inactivity")
        );
        assert!(!state.new_window_pass_through());
        assert_eq!(state.late_since(), Some(start));
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(10_000)),
            Some(Miss::EndedHere)
        );
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(10_100)),
            None
        );
    }

    #[test]
    fn leave_after_inactivity_restore_uses_only_return_window() {
        for (pointer_at, expected) in [(3600, Some(Miss::EndedHere)), (10_000, None)] {
            let start = Instant::now();
            let (mut state, generation) = open_pass_through_at(start);
            let mut watch = DropWatch::new(Backend::Wayland);
            over_page(&mut watch, 1, false, start);
            assert_eq!(
                state.tick(generation, true, start + PASS_THROUGH_INACTIVITY),
                PassThroughTick::Restore(generation + 1, "inactivity")
            );
            let _ = watch.leave(&1, false, false, start + ms(3500));
            assert_eq!(
                page_pointer(&mut watch, &mut state, start + ms(pointer_at)),
                expected,
                "pointer at {pointer_at} ms"
            );
        }
    }

    #[test]
    fn toolbar_crossing_after_inactivity_restore_uses_only_return_window() {
        for (pointer_at, expected) in [
            (3600, Some(Miss::CrossedWindow(CrossedWindow::Toolbar))),
            (10_000, None),
        ] {
            let start = Instant::now();
            let (mut state, generation) = open_pass_through_at(start);
            let mut watch = DropWatch::new(Backend::Wayland);
            over_page(&mut watch, 1, false, start);
            let _ = watch.leave(&1, false, false, start + ms(2));
            assert_eq!(
                state.tick(generation, true, start + PASS_THROUGH_INACTIVITY),
                PassThroughTick::Restore(generation + 1, "inactivity")
            );
            watch.toolbar_reached();
            watch.toolbar_left(CrossedWindow::Toolbar, start + ms(3500));
            assert_eq!(
                page_pointer(&mut watch, &mut state, start + ms(pointer_at)),
                expected,
                "pointer at {pointer_at} ms"
            );
        }
    }

    #[test]
    fn destination_absent_restore_ends_late_reporting() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        assert_eq!(state.tick(generation, false, start), PassThroughTick::Hold);
        assert_eq!(
            state.tick(generation, false, start + PASS_THROUGH_ABSENCE),
            PassThroughTick::Restore(generation + 1, "destination-absent")
        );
        assert_eq!(state.late_since(), None);
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2144)), None);
    }

    #[test]
    fn landed_drop_and_its_second_leave_end_late_reporting() {
        let start = Instant::now();
        let (mut state, _) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        assert!(state.leave(true).is_some());
        assert_eq!(state.late_since(), None);
        let _ = watch.leave(&1, true, false, start + ms(2));
        assert_eq!(state.leave(false), None);
        let _ = watch.leave(&1, false, false, start + ms(3));
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2144)), None);
    }

    #[test]
    fn pending_record_older_than_this_pass_through_is_not_reported() {
        let start = Instant::now();
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        let (mut state, _) = open_pass_through_at(start + ms(100));
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2144)), None);
    }

    #[test]
    fn toolbar_pointer_first_ends_late_reporting_without_clearing_page_pending() {
        let start = Instant::now();
        let (mut state, _) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        let _ = state.close();
        assert!(!watch.toolbar_pointer());
        assert_eq!(state.late_since(), None);
        assert_eq!(page_pointer(&mut watch, &mut state, start + ms(2144)), None);
    }

    #[test]
    fn motion_after_inactivity_replaces_the_old_late_eligibility() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        let mut watch = DropWatch::new(Backend::Wayland);
        over_page(&mut watch, 1, false, start);
        let _ = watch.leave(&1, false, false, start + ms(2));
        assert!(matches!(
            state.tick(generation, true, start + ms(3000)),
            PassThroughTick::Restore(_, "inactivity")
        ));
        let next = state.file_motion(Backend::Wayland, true, start + ms(4000));
        assert!(next.is_some_and(|next| next > generation + 1));
        assert_eq!(state.late_since(), Some(start + ms(4000)));
        assert_eq!(
            page_pointer(&mut watch, &mut state, start + ms(10_000)),
            None
        );
    }

    #[test]
    fn x11_still_reports_nothing_after_the_return_window() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        let _ = watch.leave(&1, false, true, start);
        assert_eq!(watch.pointer_returned(start + ms(401), None), None);
    }

    #[test]
    fn poll_trace_counts_open_poll_and_close_gaps() {
        let start = Instant::now();
        let (mut state, generation) = open_pass_through_at(start);
        assert_eq!(state.poll_stats(start + ms(25)), (0, ms(25)));
        assert_eq!(
            state.tick(generation, true, start + ms(50)),
            PassThroughTick::Hold
        );
        assert_eq!(
            state.tick(generation, true, start + ms(130)),
            PassThroughTick::Hold
        );
        assert_eq!(state.poll_stats(start + ms(200)), (2, ms(80)));
        assert!(state.close().is_some());
    }

    #[test]
    fn crossed_window_reason_names_a_toolbar_only_for_a_palette() {
        let toolbar = Miss::CrossedWindow(CrossedWindow::Toolbar);
        let other = Miss::CrossedWindow(CrossedWindow::Other);
        assert!(miss_reason(toolbar).contains("crossed a toolbar"));
        assert!(miss_reason(other).contains("another ChemDraft window"));
        assert!(!miss_reason(other).contains("toolbar"));
    }

    #[test]
    fn non_palette_crossing_is_recorded_and_worded_as_another_window() {
        let start = Instant::now();
        assert_eq!(crossed_window("preferences"), CrossedWindow::Other);
        assert_eq!(crossed_window("toolset-core-art"), CrossedWindow::Toolbar);
        let mut watch = DropWatch::<i32>::new(Backend::Wayland);
        watch.toolbar_left(CrossedWindow::Other, start);
        let miss = watch.pointer_returned(start + ms(30), None);
        assert_eq!(miss, Some(Miss::CrossedWindow(CrossedWindow::Other)));
        assert!(!miss_reason(miss.unwrap_or(Miss::EndedHere)).contains("toolbar"));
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
        assert_eq!(watch.pointer_returned(now + ms(10), None), None);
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
            assert_eq!(
                watch.pointer_returned(start + ms(250), None),
                None,
                "not yet"
            );
            assert!(watch.pointer_remembered());
            let leave = watch.leave(&1, false, copy, start + ms(251));
            assert_eq!(leave.report, Some(Miss::EndedHere), "{accepted} {copy}");
            assert_eq!(leave.timer, None, "already reported: no timer");
            assert!(leave.pointer);
            assert_eq!(
                watch.pointer_returned(start + ms(260), None),
                None,
                "said once"
            );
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
        assert_eq!(watch.pointer_returned(start + ms(500), None), None);

        // Pointer input after the leave reports sooner; the timer then stays quiet.
        over_page(&mut watch, 2, false, start);
        let token = watch
            .leave(&2, false, false, start + ms(9))
            .timer
            .expect("armed");
        assert_eq!(
            watch.pointer_returned(start + ms(30), None),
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
        assert_eq!(
            watch.pointer_returned(start + ms(300), None),
            None,
            "said once"
        );
    }

    #[test]
    fn a_later_position_forgets_remembered_pointer_input() {
        let start = Instant::now();
        let mut watch = x11();
        over_page(&mut watch, 1, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5), None), None);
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
        assert_eq!(watch.pointer_returned(start + ms(5), None), None);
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
            watch.pointer_returned(start + ms(30), None),
            Some(Miss::EndedHere)
        );
        assert_eq!(
            watch.pointer_returned(start + ms(40), None),
            None,
            "said once"
        );
        // The drag went elsewhere and the pointer came back later.
        position(&mut watch, 3, 200.0, 150.0, start);
        let _ = watch.leave(&3, false, true, start);
        assert_eq!(
            watch.pointer_returned(start + RETURN_WINDOW + ms(1), None),
            None
        );
        // The drag left and came back: nothing is pending while it is over the page again.
        position(&mut watch, 4, 200.0, 150.0, start);
        let _ = watch.leave(&4, false, false, start);
        position(&mut watch, 5, 200.0, 150.0, start);
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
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
            watch.pointer_returned(start + ms(401), None),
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
                watch.pointer_returned(leave_at + ms(1), None),
                Some(Miss::EndedHere),
                "{late}"
            );
            assert_eq!(
                watch.pointer_returned(leave_at + ms(2), None),
                None,
                "said once"
            );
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
            assert_eq!(
                watch.pointer_returned(leave_at - ms(6), None),
                None,
                "not yet"
            );
            let leave = watch.leave(&1, false, false, leave_at);
            assert_eq!(
                (leave.report, leave.timer),
                (Some(Miss::EndedHere), None),
                "{late}"
            );
            assert_eq!(
                watch.pointer_returned(leave_at + ms(1), None),
                None,
                "said once"
            );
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
            watch.pointer_returned(leave_at + RETURN_WINDOW, None),
            Some(Miss::EndedHere)
        );

        let mut watch = x11();
        over_page(&mut watch, 1, false, start);
        let leave = watch.leave(&1, false, false, leave_at);
        assert_eq!((leave.report, leave.timer), (None, None), "no timer armed");
        assert_eq!(
            watch.pointer_returned(leave_at + RETURN_WINDOW + ms(1), None),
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
                watch.pointer_returned(leave_at + ms(1), None),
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
            watch.pointer_returned(start + ms(520), None),
            Some(Miss::EndedHere)
        );
        assert_eq!(
            watch.pointer_returned(start + ms(530), None),
            None,
            "said once"
        );

        // Not even for a drag that was never accepted.
        over_page(&mut watch, 2, false, start);
        assert_eq!(watch.leave(&2, false, false, start + ms(9)).timer, None);
        assert_eq!(
            watch.pointer_returned(start + ms(9) + RETURN_WINDOW + ms(1), None),
            None
        );

        // Pointer input before the leave reports at the leave, as on X11.
        over_page(&mut watch, 3, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5), None), None);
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
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);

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
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);

        // And so is remembered pointer input.
        over_page(&mut watch, 4, true, start);
        assert_eq!(watch.pointer_returned(start + ms(5), None), None);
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
            watch.toolbar_left(CrossedWindow::Toolbar, start + ms(40));
            // Released over the page before it saw a position; the pointer is back.
            assert_eq!(
                watch.pointer_returned(start + ms(90), None),
                Some(Miss::CrossedWindow(CrossedWindow::Toolbar)),
                "{backend:?}"
            );
            assert_eq!(
                watch.pointer_returned(start + ms(95), None),
                None,
                "said once"
            );
        }
    }

    #[test]
    fn a_toolbar_crossing_is_not_reported_after_a_drop_or_a_position_or_late() {
        let start = Instant::now();
        let mut watch = x11();
        // Back on the page: the ordinary watch takes over.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        position(&mut watch, 1, 200.0, 150.0, start + ms(20));
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
        // Dropped on the page.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        watch.dropped();
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
        // Released somewhere else, and the pointer came back much later.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        assert_eq!(
            watch.pointer_returned(start + RETURN_WINDOW + ms(1), None),
            None
        );
        // Reached another toolbar.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        watch.toolbar_reached();
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
    }

    #[test]
    fn pointer_input_on_a_toolbar_forgets_its_crossing() {
        let start = Instant::now();
        let mut watch = x11();
        // A release refused on the toolbar gives it only drag-leave; then the pointer moves there
        // and on to the page within the return window.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        assert!(watch.toolbar_pointer(), "the crossing is forgotten");
        assert!(!watch.toolbar_pointer(), "only once");
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
        // Without that toolbar input the same return is a miss.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        assert_eq!(
            watch.pointer_returned(start + ms(30), None),
            Some(Miss::CrossedWindow(CrossedWindow::Toolbar))
        );
    }

    #[test]
    fn a_drop_leave_forgets_a_toolbar_crossing() {
        let start = Instant::now();
        let mut watch = x11();
        // wry may take the drop before our drag-drop handler runs, so only the leave is seen.
        watch.toolbar_left(CrossedWindow::Toolbar, start);
        assert_eq!(watch.leave(&1, true, true, start + ms(10)).timer, None);
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);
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
        assert_eq!(watch.pointer_returned(start + ms(9) + SETTLE, None), None);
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
        assert_eq!(watch.pointer_returned(start + ms(30), None), None);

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
