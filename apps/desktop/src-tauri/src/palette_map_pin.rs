//! Hold a palette where ChemDraft put it while the window manager maps it again.
//!
//! An X11 window manager manages a window afresh every time it is mapped. KWin (KDE Plasma,
//! XWayland included) then keeps the whole frame inside the work area (`keepInArea` in its manage
//! step), even for a window that carries USPosition (utility_window::pin_content_fit_frame). So a
//! palette the user had left overhanging a screen edge jumped fully onto the screen whenever it was
//! shown again: after a Save As or Open dialog had hidden it (utility_suspension), or when it was
//! reopened from View ▸ Toolbars. The Moved event then saved that position as the user's (GitHub
//! #304; Linux VM retest: Main moved from 450,315 to 369,315, 1680 - 1311, on a 1680-px screen).
//! None of ChemDraft's own clamps move a palette whose title strip is reachable (nor, on every
//! platform since the Nov 25 owner decision, one wider than the work area with enough of it on it:
//! lib.rs `WidePaletteReach`).
//!
//! Before such a map ChemDraft pins the palette at the position it must keep. For a short time
//! afterwards a Moved event that lands exactly where that clamp would put the pinned frame (pushed
//! fully into the one work area it overlaps most, on the axis that overhung, the other axis
//! unchanged) is the window manager's placement: it is not saved, and the palette is moved back with
//! `_NET_MOVERESIZE_WINDOW` (utility_window::move_mapped), which KWin handles as a pager's request
//! and so does not pull back into the work area. A Moved event anywhere else is a real move (a drag,
//! a window manager move the user asked for such as Alt-drag): it ends the pin and is saved as usual.
//! A move ChemDraft makes itself re-targets the pin; the earlier target is then superseded, and a
//! Moved event still on its way to it is ignored. A drag the user starts from the grip rail ends the
//! pin at once (window_drag::start). A palette
//! shown again while already at its pin's clamp (a move back lost when it was hidden) is moved back
//! at once, since the map may report no move. A palette closed while pinned saves its pin, and a
//! reopen of the same hidden window pins that position rather than the clamp it may still sit at.
//! Only Linux X11/XWayland pins palettes (utility_window::map_replaces_position); elsewhere no pin
//! exists and every Moved event is handled as before.
//!
//! A pin's clock starts again at the first look that sees its palette mapped, and those looks go
//! on until the pin ends: KWin can report its placement long after the show was requested (Linux
//! VM, 1.2.3: Main pinned at -143,159 was clamped to 0,159 after a 1.5-s pin had expired, and
//! 0,159 was saved).
//!
//! A move ChemDraft makes with a new frame size (a content fit) is not done until the window has
//! that size. Until a judged frame has it, for at most [`SIZE_SETTLE_WAIT`], a report at a
//! superseded target or its clamp is that target's, not the new one's, whatever the new target's
//! clamp at the old size would say; the pin lives at least that long. At relaunch the Main toolbar
//! saved at -279,300 on a 1680-px area is built at its registry's width, which fits, so creation
//! moves it to 0,300; its first content fit sends it back to -279,300 at 1959 px. A report of
//! 0,300 still measured at the creation width is the clamp of -279,300 at that width, whose rail
//! is off screen, so it dropped the pin and 0,300 was saved over the user's spot. The time limit
//! keeps a window manager that never grants the width from holding back moves for good; a move
//! anywhere else, or a grip drag, is the user's as before.
//!
//! A palette shown again after a dialog at its reachable pre-hide position is a dialog-restore pin
//! ([`MapPins::mark_dialog_restore`]). A window manager may place such a palette anywhere as it maps
//! it (centered, cascaded), not only at the clamp, and may do so after an earlier placement was
//! already moved back. So for the whole pin, any position that is not the target and not a
//! superseded target is the map's: it is moved back with the same budget of moves back as a clamp,
//! then held, and never saved; the pin stays after a move back lands. The owner accepted (QN-08)
//! that a move the window manager makes for the user in that time (Alt-drag, keyboard move) is
//! treated the same way, since it carries no sign that the user asked for it; a drag from
//! ChemDraft's grip rail ends the pin first. Ordinary pins (a reopen, a creation) keep the rule
//! above.
//!
//! A window manager can still report its clamp after the hold has ended. A pin of any kind that
//! expired by itself is remembered, with the frame sizes its target had: a Moved event at its
//! predicted clamp within [`EXPIRED_PIN_MEMORY`] of the expiry is a late clamp
//! ([`MovedDecision::LateClamp`]). It is neither saved nor moved back (the palette stays at the
//! clamp until it is next hidden and shown), and that one position stays held, with no time limit,
//! so later reports of it are not saved either, and a hide or close keeps the target. A grip drag,
//! a report anywhere else, a close, a new pin or an unreachable target title ends the memory; the
//! owner accepted that a window-manager move made for the user to exactly that clamp is not saved.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// How long a move to the window manager's clamp counts as its placement: from the first look that
/// sees the palette mapped ([`MapPins::mapped_look`]), or from the pin while no look has. A busy
/// main thread can hand ChemDraft the window manager's Moved event over a second after the map.
const PIN_DURATION: Duration = Duration::from_secs(5);
/// How long a pin that expired by itself is remembered for a Moved event at its predicted clamp
/// ([`MovedDecision::LateClamp`]), and to log a Moved event that arrives just after it
/// ([`MapPins::expired_pin`]). Once a late clamp is held the record stays until something ends it.
const EXPIRED_PIN_MEMORY: Duration = Duration::from_secs(10);
/// How many times a pin moves the palette back before it leaves the window manager's position.
const MAX_CORRECTIONS: u8 = 2;
/// Pixels of slack for a window manager rounding a position.
const TOLERANCE: i32 = 2;
/// How long after ChemDraft moves a pinned palette with a new frame size a report at a superseded
/// target, measured at another size, still counts as that target's ([`Pin::settling`]). GTK and the
/// window manager acknowledge a resize in a round trip, but a busy main thread can hand ChemDraft a
/// Moved event over a second late ([`PIN_DURATION`]).
const SIZE_SETTLE_WAIT: Duration = Duration::from_secs(3);
/// How often a palette just shown again is looked at for a frame already at its pin's clamp.
/// Only Linux waits for the map on the GTK main loop.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) const AFTER_MAP_INTERVAL: Duration = Duration::from_millis(50);
/// How long to wait for that palette to be mapped before giving up on the look.
pub(crate) const AFTER_MAP_WAIT: Duration = Duration::from_millis(500);

/// A physical position or frame size, in pixels.
type Pixels = (i32, i32);

/// A target ChemDraft moved a pinned palette away from, with every outer frame size it had there
/// (empty when none was known).
#[derive(Debug, Clone)]
struct SupersededTarget {
    position: Pixels,
    sizes: Vec<Pixels>,
}

/// The outer frame size ChemDraft asked for as it moved a pinned palette, until a judged frame has it
/// or `until` passes ([`Pin::settling`]).
#[derive(Debug, Clone, Copy)]
struct Settling {
    size: Pixels,
    until: Instant,
}

/// A palette closed while pinned, or while it held a late clamp: the position saved for it, and
/// every outer frame size its pin target had (empty when the saved position was not the target).
/// A reopen of the same hidden window that still sits at the clamp of any of those frames, or at
/// the late clamp it held (`held`), starts from `position`: a content fit in place may have shrunk
/// the frame after the window manager clamped the one it mapped.
#[derive(Debug, Clone)]
pub(crate) struct ClosedPin {
    pub(crate) position: Pixels,
    sizes: Vec<Pixels>,
    /// The late clamp held when the palette was closed ([`MovedDecision::LateClamp`]), if any.
    held: Option<Pixels>,
}

impl From<Pixels> for ClosedPin {
    fn from(position: Pixels) -> Self {
        Self {
            position,
            sizes: Vec::new(),
            held: None,
        }
    }
}

/// A monitor's work area, in the same physical pixels as the outer positions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WorkArea {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: i32,
    pub(crate) height: i32,
}

/// What a Moved event is judged against: the palette's outer frame size, the current work areas,
/// and whether the palette's title strip could be grabbed at a given outer position (its grip
/// rail; also, for a palette wider than the work area, enough of the frame on it: lib.rs
/// `WidePaletteReach`, on for every platform, though only Linux X11 has pins). A frame wider than its work area is always pushed to the area's left edge
/// ([`clamp_axis`]), so such a palette dropped with its rail off the left edge and pushed to x = 0
/// as it is mapped again is moved back to where it was dropped.
pub(crate) struct Layout<'a> {
    pub(crate) size: (i32, i32),
    pub(crate) work_areas: &'a [WorkArea],
    pub(crate) title_reachable: &'a dyn Fn((i32, i32)) -> bool,
}

/// What a Moved event of a palette means for its pin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MovedDecision {
    /// Not pinned (or the pin expired): handle the move as usual.
    Unpinned,
    /// The palette is at its pin: handle the move as usual.
    AtPin,
    /// The window manager clamped it (or, for a dialog-restore pin, placed it anywhere) as it
    /// mapped it: do not save it, and move it back here.
    Reassert((i32, i32)),
    /// Still placed there after the moves back, or a dialog-restore pin's move back from this
    /// position is still on its way: do not save it, and do not move it again.
    Hold((i32, i32)),
    /// A move to a target ChemDraft has since replaced (a correction or clamp still on its way):
    /// do not save it and do not move it; ChemDraft's newer move follows.
    Superseded,
    /// The predicted clamp of a pin that expired by itself, reported after the hold, or a later
    /// report of the clamp so held: do not save it, and do not move it. Carries the expired target.
    LateClamp((i32, i32)),
    /// Not where the window manager's clamp would put it, so the user moved it: the pin is gone,
    /// handle the move as usual. Never for a dialog-restore pin, which treats any such position as
    /// the window manager's placement.
    Moved,
    /// The window manager clamped it, but the pinned position's title strip can no longer be
    /// grabbed on the current monitors: the pin is gone, handle the move as usual.
    Unreachable((i32, i32)),
}

impl MovedDecision {
    /// Whether the Moved event so judged must not be saved as the user's position: the window
    /// manager's placement, or a move still on its way to a target ChemDraft has since replaced.
    pub(crate) fn withholds_save(self) -> bool {
        matches!(
            self,
            Self::Reassert(_) | Self::Hold(_) | Self::Superseded | Self::LateClamp(_)
        )
    }
}

#[derive(Debug, Clone)]
struct Pin {
    position: (i32, i32),
    /// The outer frame size last seen while `position` was the target, if any was.
    size: Option<(i32, i32)>,
    /// Every outer frame size seen while `position` was the target, `size` included unless it was
    /// only carried over from an earlier target. A content fit in place can shrink the frame
    /// before the window manager's clamp of the frame it mapped is handled: that clamp is still
    /// predicted with the size it was made for, not only with the size the frame has now.
    sizes: Vec<(i32, i32)>,
    until: Instant,
    /// Whether a look has seen the palette mapped, which restarted `until`
    /// ([`MapPins::mapped_look`]).
    mapped: bool,
    corrections: u8,
    /// The clamp position a move back was last sent for, by a Moved event or a look: a look that
    /// finds the frame still there does not send another one (the first is on its way).
    answered: Option<Pixels>,
    /// Earlier targets ChemDraft moved the palette away from while it was pinned, each with the
    /// frame size it had then: a late clamp of an old target is predicted with the old frame, not
    /// with the size a content fit has given it since.
    superseded: Vec<SupersededTarget>,
    /// A dialog-restore pin ([`MapPins::mark_dialog_restore`]): any unexplained position is the
    /// map's placement, and the pin stays after a move back lands.
    restore: bool,
    /// The frame size ChemDraft's last move asked for, while no judged frame has had it: a report
    /// at a superseded target measured at another size is still on its way to that target
    /// ([`Pin::unsettled`]).
    settling: Option<Settling>,
}

/// A pin that expired by itself: its target, when it expired, every outer frame size the target
/// had (the pin's `sizes`, which predict its clamp), and the late clamp it holds, once a Moved event
/// was judged one ([`MovedDecision::LateClamp`]). A content fit that moved the palette with no live
/// pin gives the record its new target and frame ([`MapPins::fit_moved_unpinned`]), and `left`: the
/// spot it moved the palette from, with the frame it had there.
#[derive(Debug, Clone)]
struct ExpiredPin {
    position: Pixels,
    at: Instant,
    sizes: Vec<Pixels>,
    held: Option<Pixels>,
    left: Option<SupersededTarget>,
}

impl ExpiredPin {
    /// Whether a content fit with no live pin made this record ([`MapPins::fit_moved_unpinned`])
    /// within the last [`EXPIRED_PIN_MEMORY`]. That deadline is never extended.
    fn fit_live(&self, now: Instant) -> bool {
        self.left.is_some() && now.saturating_duration_since(self.at) < EXPIRED_PIN_MEMORY
    }

    /// Whether `position` is at the spot the fit left: within the rounding slack, and nearer it
    /// than the target when it is near both (a fit that moved the palette by a pixel or two).
    fn at_left(&self, position: Pixels) -> bool {
        self.left.as_ref().is_some_and(|left| {
            near(position, left.position)
                && (!near(position, self.position)
                    || distance(position, left.position) < distance(position, self.position))
        })
    }

    /// Whether `position` measured at `size` is a late report of the frame the fit replaced: at
    /// the spot it left, with the frame it had there, within the fit's memory.
    fn left_report(&self, position: Pixels, size: Pixels, now: Instant) -> bool {
        self.fit_live(now)
            && self.at_left(position)
            && self
                .left
                .as_ref()
                .is_some_and(|left| left.sizes.contains(&size))
    }
}

/// Where a reported position lies relative to a pin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Spot {
    /// At the pin target, within the rounding slack.
    Target,
    /// Where the window manager's map clamp puts the pinned frame.
    Clamp,
    /// At a target ChemDraft has since replaced, or at that target's clamp.
    Superseded,
    /// Anywhere else: a real move.
    Elsewhere,
}

/// Pinned palettes by window label, with physical outer positions.
#[derive(Default)]
pub(crate) struct MapPins {
    pins: HashMap<String, Pin>,
    /// Palettes closed while pinned, with the position saved for them and the frame sizes their
    /// target had: a reopen of the same hidden window pins that position, not the clamp the hidden
    /// window may still sit at.
    closed: HashMap<String, ClosedPin>,
    /// Pins that expired by themselves in the last [`EXPIRED_PIN_MEMORY`], or that hold a late
    /// clamp, for the late clamp and the diagnostic.
    expired: HashMap<String, ExpiredPin>,
}

fn near(a: (i32, i32), b: (i32, i32)) -> bool {
    (a.0 - b.0).abs() <= TOLERANCE && (a.1 - b.1).abs() <= TOLERANCE
}

fn distance(a: (i32, i32), b: (i32, i32)) -> i64 {
    (i64::from(a.0) - i64::from(b.0)).abs() + (i64::from(a.1) - i64::from(b.1)).abs()
}

/// Where keeping a frame of `length` starting at `start` inside `[area_start, area_start +
/// area_length)` puts it: unchanged when it does not overhang, else pushed in from the far edge and
/// then the near one, as KWin's `keepInArea` does (a frame longer than the area starts at its edge).
fn clamp_axis(start: i32, length: i32, area_start: i32, area_length: i32) -> i32 {
    let area_end = area_start.saturating_add(area_length);
    if start >= area_start && start.saturating_add(length) <= area_end {
        return start;
    }
    start.min(area_end.saturating_sub(length)).max(area_start)
}

/// How many pixels of `[start, start + length)` lie in `[area_start, area_start + area_length)`.
fn overlap_length(start: i32, length: i32, area_start: i32, area_length: i32) -> i64 {
    let end = i64::from(start) + i64::from(length);
    let area_end = i64::from(area_start) + i64::from(area_length);
    (end.min(area_end) - i64::from(start).max(i64::from(area_start))).max(0)
}

/// The work area a window manager keeps a frame at `position` inside as it maps it: the one the
/// frame overlaps most (the first of equal ones). KWin clamps into the area of the one output the
/// window is placed on, not into every area the frame touches.
fn placement_area(
    position: (i32, i32),
    size: (i32, i32),
    work_areas: &[WorkArea],
) -> Option<&WorkArea> {
    let mut best: Option<(&WorkArea, i64)> = None;
    for area in work_areas {
        let overlap = overlap_length(position.0, size.0, area.x, area.width)
            * overlap_length(position.1, size.1, area.y, area.height);
        let better = match best {
            Some((_, most)) => overlap > most,
            None => true,
        };
        if overlap > 0 && better {
            best = Some((area, overlap));
        }
    }
    best.map(|(area, _)| area)
}

/// Where a window manager keeping a frame of `size` at `target` inside its placement work area
/// puts it, when that moves it at all. The clamp moves only the axis that overhung that area.
fn predicted_clamp(
    target: (i32, i32),
    size: (i32, i32),
    work_areas: &[WorkArea],
) -> Option<(i32, i32)> {
    let area = placement_area(target, size, work_areas)?;
    let clamp = (
        clamp_axis(target.0, size.0, area.x, area.width),
        clamp_axis(target.1, size.1, area.y, area.height),
    );
    (clamp != target).then_some(clamp)
}

/// Whether `position` is where a window manager's map clamp puts a frame of `size` pinned at
/// `target`. A 1-2 px overhang puts the clamp within the target's rounding slack, so a position
/// near both counts as the clamp when it is nearer the clamp: an exact clamp is not the target.
fn is_clamp_of(
    target: (i32, i32),
    size: (i32, i32),
    position: (i32, i32),
    work_areas: &[WorkArea],
) -> bool {
    predicted_clamp(target, size, work_areas).is_some_and(|clamp| {
        near(position, clamp)
            && (!near(position, target) || distance(position, clamp) < distance(position, target))
    })
}

impl Pin {
    /// Remember that the target's frame has had `size`.
    fn record_size(&mut self, size: (i32, i32)) {
        self.size = Some(size);
        if !self.sizes.contains(&size) {
            self.sizes.push(size);
        }
    }

    /// Whether the frame does not yet have the size ChemDraft's last move asked for, within
    /// [`SIZE_SETTLE_WAIT`] of that move.
    fn unsettled(&self, size: Pixels, now: Instant) -> bool {
        self.settling
            .is_some_and(|settling| settling.size != size && now < settling.until)
    }

    /// Whether `position` is a superseded target, or that target's clamp with a frame it had (with
    /// the current frame when none was known).
    fn at_superseded(&self, position: (i32, i32), layout: &Layout<'_>) -> bool {
        self.superseded.iter().any(|old| {
            if near(position, old.position) {
                return true;
            }
            if old.sizes.is_empty() {
                return is_clamp_of(old.position, layout.size, position, layout.work_areas);
            }
            old.sizes
                .iter()
                .any(|size| is_clamp_of(old.position, *size, position, layout.work_areas))
        })
    }

    fn spot(&self, position: (i32, i32), layout: &Layout<'_>, now: Instant) -> Spot {
        // Measured before the frame has the size ChemDraft moved it with: a report at a superseded
        // target is that target's, even where it is also the new target's clamp at the old size.
        if self.unsettled(layout.size, now)
            && !near(position, self.position)
            && self.at_superseded(position, layout)
        {
            return Spot::Superseded;
        }
        let clamp = std::iter::once(layout.size)
            .chain(self.sizes.iter().copied())
            .any(|size| is_clamp_of(self.position, size, position, layout.work_areas));
        if clamp {
            return Spot::Clamp;
        }
        if near(position, self.position) {
            return Spot::Target;
        }
        if self.at_superseded(position, layout) {
            Spot::Superseded
        } else {
            Spot::Elsewhere
        }
    }
}

impl MapPins {
    fn prune(&mut self, now: Instant) {
        let expired = &mut self.expired;
        self.pins.retain(|label, pin| {
            let live = now < pin.until;
            if !live {
                expired.insert(
                    label.clone(),
                    ExpiredPin {
                        position: pin.position,
                        at: pin.until,
                        sizes: pin.sizes.clone(),
                        held: None,
                        left: None,
                    },
                );
            }
            live
        });
        self.expired.retain(|_, record| {
            record.held.is_some() || now.saturating_duration_since(record.at) < EXPIRED_PIN_MEMORY
        });
    }

    /// Hold `label` at `target` through the map that is about to happen. `size` is its outer
    /// frame, when known.
    pub(crate) fn pin(
        &mut self,
        label: &str,
        target: impl Into<ClosedPin>,
        size: Option<(i32, i32)>,
        now: Instant,
    ) {
        self.prune(now);
        self.closed.remove(label);
        self.expired.remove(label);
        let ClosedPin {
            position, sizes, ..
        } = target.into();
        let mut pin = Pin {
            position,
            size: None,
            sizes,
            until: now + PIN_DURATION,
            mapped: false,
            corrections: 0,
            answered: None,
            superseded: Vec::new(),
            restore: false,
            settling: None,
        };
        if let Some(size) = size {
            pin.record_size(size);
        }
        self.pins.insert(label.to_string(), pin);
    }

    /// ChemDraft moved a pinned palette itself (content fit, off-screen recovery): hold it there.
    /// `size` is the outer frame it moved the palette with, when known. The old target is
    /// superseded, with every frame size it had: a correction or clamp still on its way to it is
    /// ignored, and the new target gets its own moves back. Every target keeps its own sizes, so a
    /// target replaced before any Moved event reached it is still judged with its own frames.
    /// Until a judged frame has `size`, for at most [`SIZE_SETTLE_WAIT`], a report at a superseded
    /// target measured at another size is that target's ([`Pin::unsettled`]), and the pin lives at
    /// least that long.
    pub(crate) fn moved_by_chemdraft(
        &mut self,
        label: &str,
        position: (i32, i32),
        size: Option<(i32, i32)>,
        now: Instant,
    ) {
        self.prune(now);
        if let Some(pin) = self.pins.get_mut(label) {
            if pin.position != position {
                let old = std::mem::replace(&mut pin.position, position);
                let old_size = pin.size;
                let mut old_sizes = std::mem::replace(&mut pin.sizes, size.into_iter().collect());
                if old_sizes.is_empty() {
                    // Only a size carried over from an earlier target, if that.
                    old_sizes.extend(old_size);
                }
                pin.size = size.or(old_size);
                pin.superseded.push(SupersededTarget {
                    position: old,
                    sizes: old_sizes,
                });
                pin.corrections = 0;
                pin.answered = None;
                pin.settling = size.map(|size| Settling {
                    size,
                    until: now + SIZE_SETTLE_WAIT,
                });
                if size.is_some() {
                    pin.until = pin.until.max(now + SIZE_SETTLE_WAIT);
                }
            } else if let Some(size) = size {
                pin.record_size(size);
            }
        }
    }

    /// X11/XWayland: ChemDraft's content fit moved `label` from `left` (outer frame `left_size`) to
    /// `position` (outer frame `size`), each frame when known. With a live pin this does nothing:
    /// [`Self::moved_by_chemdraft`] retargets the pin. With none (the fit came after the pin had
    /// expired, on a slow machine), the record of the expired pin is given the new target and frame
    /// and a fresh [`EXPIRED_PIN_MEMORY`], or is created if it is gone. A Moved event at the new
    /// target's predicted clamp is then a late clamp ([`MovedDecision::LateClamp`]), and one at
    /// `left` measured at `left_size` (when that differs from `size`) within the memory is a late
    /// report of the frame the fit replaced: neither is saved. Until that memory ends, a report at
    /// the new target does not end the record (the window manager may push the frame again), and a
    /// hide or close of a palette at the spot it left, or at the target's clamp, keeps the target
    /// ([`Self::keeps_position`]). This only decides what is saved; it moves nothing and starts no
    /// pin.
    pub(crate) fn fit_moved_unpinned(
        &mut self,
        label: &str,
        left: Pixels,
        left_size: Option<Pixels>,
        position: Pixels,
        size: Option<Pixels>,
        now: Instant,
    ) {
        self.prune(now);
        // Exactly: a fit that moves the palette by a pixel or two still replaces its frame.
        if self.pins.contains_key(label) || left == position {
            return;
        }
        self.expired.insert(
            label.to_string(),
            ExpiredPin {
                position,
                at: now,
                sizes: size.into_iter().collect(),
                held: None,
                // Only a frame the fit replaced tells a late report from a move back there.
                left: Some(SupersededTarget {
                    position: left,
                    sizes: left_size
                        .filter(|left_size| Some(*left_size) != size)
                        .into_iter()
                        .collect(),
                }),
            },
        );
    }

    /// ChemDraft resized a pinned palette without moving it (a content fit in place): the target
    /// stays, but it now has this outer frame as well, so a later retarget archives it with the
    /// frames it really had. The target is left alone even when the palette sits at its clamp:
    /// only the size changed. The frames it had before stay known, so a clamp the window manager
    /// made of the earlier frame, reported after the resize, is still recognised as its clamp.
    pub(crate) fn resized_by_chemdraft(&mut self, label: &str, size: (i32, i32), now: Instant) {
        self.prune(now);
        if let Some(pin) = self.pins.get_mut(label) {
            pin.record_size(size);
        }
    }

    /// The user is dragging the palette from its grip rail, or its window is gone: every later move
    /// is not a map's. A dialog-restore pin ends here too, before the native drag starts.
    pub(crate) fn forget(&mut self, label: &str) {
        self.pins.remove(label);
        self.closed.remove(label);
        self.expired.remove(label);
    }

    /// The live pin of `label` holds a palette shown again after a dialog at its reachable
    /// pre-hide position: for the rest of the pin, any position the window manager reports that is
    /// neither the target nor a superseded target is its placement of the mapped palette, not only
    /// the predicted clamp. Such a position is moved back with the pin's budget of moves back and
    /// then held, and is never saved; the pin stays after a move back lands, so a later placement
    /// is undone too. Returns whether `label` had a live pin to mark. The caller marks only a pin
    /// at the pre-hide position (X11/XWayland, title reachable there), before the show.
    pub(crate) fn mark_dialog_restore(&mut self, label: &str, now: Instant) -> bool {
        self.prune(now);
        match self.pins.get_mut(label) {
            Some(pin) => {
                pin.restore = true;
                true
            }
            None => false,
        }
    }

    /// The palette is being closed: its pin ends. `kept` is the position saved for it when it was
    /// pinned as the close began (the caller's one look at the pin, so an expiry during the close
    /// changes nothing); a reopen of the same hidden window then starts from `kept`
    /// ([`Self::reopen_position`]). `None` leaves no record. When `kept` is the pin's target, the
    /// record keeps every frame size the target had, so the clamp of the frame it was mapped with
    /// is still recognized after a content fit has resized it. With no live pin but a held late
    /// clamp, a record is kept only when `kept` is exactly the expired target (what
    /// [`Self::position_to_keep`] returns when it keeps it), with the held clamp and the frame sizes
    /// that predicted it; any other `kept` leaves no record. A record of a content fit with no live
    /// pin ([`Self::fit_moved_unpinned`]) is closed the same way, with the spot the fit left as its
    /// held position when no clamp was held.
    pub(crate) fn close(&mut self, label: &str, kept: Option<(i32, i32)>) {
        let expired = self.expired.remove(label);
        let pin = self.pins.remove(label);
        if pin.is_none() {
            // The caller judged a record of a content fit with no live pin as it began the close
            // ([`Self::keeps_position`]); it is kept like a held late clamp.
            if let Some(record) =
                expired.filter(|record| record.held.is_some() || record.left.is_some())
            {
                if kept == Some(record.position) {
                    // A hidden window still at the spot the fit left reopens at the target too.
                    let held = record
                        .held
                        .or_else(|| record.left.as_ref().map(|left| left.position));
                    self.closed.insert(
                        label.to_string(),
                        ClosedPin {
                            position: record.position,
                            sizes: record.sizes,
                            held,
                        },
                    );
                } else {
                    self.closed.remove(label);
                }
                return;
            }
        }
        match kept {
            Some(kept) => {
                let sizes = pin
                    .filter(|pin| near(pin.position, kept))
                    .map(|pin| pin.sizes)
                    .unwrap_or_default();
                self.closed.insert(
                    label.to_string(),
                    ClosedPin {
                        position: kept,
                        sizes,
                        held: None,
                    },
                );
            }
            None => {
                self.closed.remove(label);
            }
        }
    }

    /// Where to pin a palette closed while pinned as it is shown again: the position saved at the
    /// close, as long as its hidden window (`live`) is still there or at that position's clamp,
    /// where a close before the move back landed left it, or at the late clamp it held. The clamp
    /// is predicted with the frame the window has now and with every frame the pin target had
    /// before the close. Anything else
    /// moved it since, and `None` leaves the caller to its live frame. Consumes the record.
    pub(crate) fn take_closed_pin(
        &mut self,
        label: &str,
        live: Option<(i32, i32)>,
        layout: &Layout<'_>,
    ) -> Option<ClosedPin> {
        let closed = self.closed.remove(label)?;
        let still_at_pin = live.is_none_or(|live| {
            near(live, closed.position)
                || closed.held.is_some_and(|held| near(live, held))
                || std::iter::once(layout.size)
                    .chain(closed.sizes.iter().copied())
                    .any(|size| is_clamp_of(closed.position, size, live, layout.work_areas))
        });
        still_at_pin.then_some(closed)
    }

    /// Whether `label` was closed while pinned and has not been shown again since.
    pub(crate) fn was_closed_while_pinned(&self, label: &str) -> bool {
        self.closed.contains_key(label)
    }

    /// The live pin target of `label`, if it has one.
    pub(crate) fn target(&mut self, label: &str, now: Instant) -> Option<(i32, i32)> {
        self.prune(now);
        self.pins.get(label).map(|pin| pin.position)
    }

    /// The position to save or remember for `label` instead of its `live` frame: while a pin is
    /// live, the live frame may be the window manager's clamp, so the pin target is the user's.
    /// A live frame that is neither the target, its clamp nor a superseded target is a real move
    /// whose Moved event has yet to run (judged against `layout` when the caller has one): it wins.
    /// For a dialog-restore pin such a frame is the window manager's placement, so the target wins,
    /// unless the target's title can no longer be grabbed: then the live frame does.
    ///
    /// With no live pin but a held late clamp ([`MovedDecision::LateClamp`]), the expired target
    /// wins when `live` is unknown, or within the rounding slack of the held clamp and (given a
    /// `layout`) the target's title is reachable; with no `layout`, the coordinates alone decide.
    /// Within the memory of a content fit with no live pin ([`Self::fit_moved_unpinned`]), the
    /// fit's target also wins when `live` is unknown, at the spot the fit left measured at the frame
    /// it had there, or at the target's predicted clamp with its title reachable; with no `layout`,
    /// at the spot it left by its coordinates alone. Anything else keeps `live`. The record is not
    /// changed.
    pub(crate) fn position_to_keep(
        &mut self,
        label: &str,
        live: Option<(i32, i32)>,
        layout: Option<&Layout<'_>>,
        now: Instant,
    ) -> Option<(i32, i32)> {
        self.prune(now);
        let Some(pin) = self.pins.get(label) else {
            let Some(record) = self.expired.get(label) else {
                return live;
            };
            let target = record.position;
            let reachable = |layout: &Layout<'_>| (layout.title_reachable)(target);
            let keep_held = record.held.is_some_and(|held| {
                live.is_none_or(|live| near(live, held) && layout.is_none_or(reachable))
            });
            let keep_fit = record.fit_live(now)
                && live.is_none_or(|live| match layout {
                    Some(layout) => {
                        record.left_report(live, layout.size, now)
                            || (std::iter::once(layout.size)
                                .chain(record.sizes.iter().copied())
                                .any(|size| is_clamp_of(target, size, live, layout.work_areas))
                                && reachable(layout))
                    }
                    None => record.at_left(live),
                });
            return if keep_held || keep_fit {
                Some(target)
            } else {
                live
            };
        };
        match (live, layout) {
            (Some(live), Some(layout)) => {
                let spot = pin.spot(live, layout, now);
                let keep_live = if pin.restore {
                    spot != Spot::Target && !(layout.title_reachable)(pin.position)
                } else {
                    spot == Spot::Elsewhere
                };
                Some(if keep_live { live } else { pin.position })
            }
            _ => Some(pin.position),
        }
    }

    /// A pinned palette was just shown again and its `live` frame already sits at the pin's clamp.
    /// The window manager may report no move for it (the frame was clamped before and the move back
    /// was lost when it was hidden), so the move back is due now: returns the target to move it to,
    /// and counts it as one of the pin's moves back. `None` when no move back is due, including
    /// when one was already sent for this very position and has yet to land. A dialog-restore pin
    /// moves back from any position that is not its target or a superseded target, from the same
    /// budget as its Moved events.
    pub(crate) fn correction_due(
        &mut self,
        label: &str,
        live: (i32, i32),
        layout: &Layout<'_>,
        now: Instant,
    ) -> Option<(i32, i32)> {
        self.prune(now);
        let pin = self.pins.get_mut(label)?;
        let placement = match pin.spot(live, layout, now) {
            Spot::Clamp => true,
            Spot::Elsewhere => pin.restore,
            Spot::Target | Spot::Superseded => false,
        };
        if pin.answered.is_some_and(|answered| near(answered, live))
            || !placement
            || pin.corrections >= MAX_CORRECTIONS
            || !(layout.title_reachable)(pin.position)
        {
            return None;
        }
        pin.corrections += 1;
        pin.answered = Some(live);
        Some(pin.position)
    }

    /// One look at `label` while it is mapped (see [`after_map_step`]): `live` is its frame now,
    /// and `looks` what the same run of looks saw before. The first look at a pin starts its clock
    /// again, so the pin lasts [`PIN_DURATION`] from the map rather than from the show request.
    /// Returns whether to judge the frame now ([`Self::correction_due`]): at the run's first look,
    /// which catches a palette mapped at its old clamp with no Moved event, and after that only
    /// once the frame has stayed at a new position since the previous look, so that a Moved event
    /// reporting that position is handled first. Never at the target, and once per position. A look
    /// that finds a dialog-restore pin's palette at its target acknowledges a move back that landed
    /// with no Moved event, so a later placement at the same point is moved back again.
    pub(crate) fn mapped_look(
        &mut self,
        label: &str,
        live: (i32, i32),
        looks: &mut AfterMapLooks,
        now: Instant,
    ) -> bool {
        self.prune(now);
        let first = !std::mem::replace(&mut looks.mapped, true);
        let previous = looks.previous.replace(live);
        if previous != Some(live) {
            looks.judged = None;
        }
        let Some(pin) = self.pins.get_mut(label) else {
            return false;
        };
        if !pin.mapped {
            pin.mapped = true;
            pin.until = pin.until.max(now + PIN_DURATION);
        }
        if pin.restore && near(live, pin.position) {
            pin.answered = None;
        }
        let due =
            live != pin.position && looks.judged != Some(live) && (first || previous == Some(live));
        if due {
            looks.judged = Some(live);
        }
        due
    }

    /// The target of `label`'s pin and how long ago it expired, when it expired by itself within
    /// the last [`EXPIRED_PIN_MEMORY`] and no newer pin, close or drag has replaced it, or when it
    /// holds a late clamp, however long ago its pin expired. `Some` also tells the caller to judge
    /// a Moved event with [`Self::moved`] (or [`Self::moved_without_frame`]): it may be a late
    /// clamp ([`MovedDecision::LateClamp`]). Any other Moved event is handled as usual.
    pub(crate) fn expired_pin(
        &mut self,
        label: &str,
        now: Instant,
    ) -> Option<((i32, i32), Duration)> {
        self.prune(now);
        self.expired
            .get(label)
            .map(|record| (record.position, now.saturating_duration_since(record.at)))
    }

    /// Whether a hide or close of `label` must judge its live frame with [`Self::position_to_keep`]:
    /// it has a live pin, it holds a late clamp ([`MovedDecision::LateClamp`]), or a content fit
    /// with no live pin moved it within the last [`EXPIRED_PIN_MEMORY`]
    /// ([`Self::fit_moved_unpinned`]).
    pub(crate) fn keeps_position(&mut self, label: &str, now: Instant) -> bool {
        self.prune(now);
        self.pins.contains_key(label)
            || self
                .expired
                .get(label)
                .is_some_and(|record| record.held.is_some() || record.fit_live(now))
    }

    /// A Moved event of `label` at `position`, judged against its live pin, or with none against
    /// the pin that expired by itself ([`MovedDecision::LateClamp`]).
    pub(crate) fn moved(
        &mut self,
        label: &str,
        position: (i32, i32),
        layout: &Layout<'_>,
        now: Instant,
    ) -> MovedDecision {
        self.prune(now);
        let Some(pin) = self.pins.get_mut(label) else {
            return self.moved_after_expiry(label, position, layout, now);
        };
        let target = pin.position;
        if pin
            .settling
            .is_some_and(|settling| settling.size == layout.size || now >= settling.until)
        {
            // The frame has the size ChemDraft asked for (or the wait is over): judged as usual.
            pin.settling = None;
        }
        match pin.spot(position, layout, now) {
            Spot::Target => {
                pin.record_size(layout.size);
                if pin.restore {
                    // A dialog restore holds for its whole time: the window manager can place the
                    // palette again after a move back has landed. The move back is acknowledged, so
                    // a later placement at the same point gets its own; the count stays.
                    pin.answered = None;
                } else if pin.corrections > 0 {
                    // Before any move back, the window manager's placement may still be on its way
                    // (GTK reports the requested position first). Once a move back has landed, it
                    // is done.
                    self.pins.remove(label);
                }
                MovedDecision::AtPin
            }
            Spot::Superseded => MovedDecision::Superseded,
            Spot::Elsewhere if !pin.restore => {
                self.pins.remove(label);
                MovedDecision::Moved
            }
            Spot::Clamp | Spot::Elsewhere => {
                pin.record_size(layout.size);
                if !(layout.title_reachable)(target) {
                    self.pins.remove(label);
                    return MovedDecision::Unreachable(target);
                }
                if pin.restore
                    && pin
                        .answered
                        .is_some_and(|answered| near(answered, position))
                {
                    // The same position reported again while its move back is on its way: hold it
                    // without spending another move back.
                    return MovedDecision::Hold(target);
                }
                // A look after the map leaves this position to the move back decided here.
                pin.answered = Some(position);
                if pin.corrections >= MAX_CORRECTIONS {
                    return MovedDecision::Hold(target);
                }
                pin.corrections += 1;
                MovedDecision::Reassert(target)
            }
        }
    }

    /// [`Self::moved`] with no live pin. A held late clamp is judged by its coordinates: the same
    /// position again (with the target's title reachable) stays held, with no drift and no time
    /// limit; anything else ends the memory, another remembered size's clamp included. Not held
    /// yet, a report at the predicted clamp of the expired target, for the current frame or any
    /// frame the target had, is held when the target's title is reachable; anything else keeps
    /// the record only at the target. Within [`EXPIRED_PIN_MEMORY`] of a content fit that moved the
    /// palette with no live pin, a report at the spot the fit left, measured at the frame it had
    /// there, is a late report of that frame: it is not saved and changes nothing. For such a
    /// record a report at the target (the fit's move landing after the window manager pushed the
    /// new frame) lets go of the held clamp but keeps the record until that memory ends, never
    /// longer, so a push that follows is held again.
    fn moved_after_expiry(
        &mut self,
        label: &str,
        position: (i32, i32),
        layout: &Layout<'_>,
        now: Instant,
    ) -> MovedDecision {
        let Some(record) = self.expired.get_mut(label) else {
            return MovedDecision::Unpinned;
        };
        let target = record.position;
        if record.left_report(position, layout.size, now) {
            return MovedDecision::LateClamp(target);
        }
        if let Some(held) = record.held {
            if near(position, held) && (layout.title_reachable)(target) {
                return MovedDecision::LateClamp(target);
            }
            if record.fit_live(now) && near(position, target) && !record.at_left(position) {
                record.held = None;
            } else {
                self.expired.remove(label);
            }
            return MovedDecision::Unpinned;
        }
        let clamp = std::iter::once(layout.size)
            .chain(record.sizes.iter().copied())
            .any(|size| is_clamp_of(target, size, position, layout.work_areas));
        if clamp {
            if (layout.title_reachable)(target) {
                record.held = Some(position);
                if !record.sizes.contains(&layout.size) {
                    // A reopen after a resize still predicts this clamp.
                    record.sizes.push(layout.size);
                }
                return MovedDecision::LateClamp(target);
            }
            self.expired.remove(label);
        } else if !near(position, target) {
            self.expired.remove(label);
        }
        MovedDecision::Unpinned
    }

    /// A Moved event of `label` whose frame could not be read: only a held late clamp is judged,
    /// by its coordinates alone. The held position again gives [`MovedDecision::LateClamp`] and
    /// leaves the record as it is; anything else ends the memory. With a live pin or no held late
    /// clamp, [`MovedDecision::Unpinned`] and nothing changes: a first late clamp needs a frame and
    /// a reachable title.
    pub(crate) fn moved_without_frame(
        &mut self,
        label: &str,
        position: (i32, i32),
        now: Instant,
    ) -> MovedDecision {
        self.prune(now);
        if self.pins.contains_key(label) {
            return MovedDecision::Unpinned;
        }
        let Some((target, held)) = self
            .expired
            .get(label)
            .and_then(|record| record.held.map(|held| (record.position, held)))
        else {
            return MovedDecision::Unpinned;
        };
        if near(position, held) {
            return MovedDecision::LateClamp(target);
        }
        self.expired.remove(label);
        MovedDecision::Unpinned
    }
}

/// What one look at a palette just shown again does (see [`AFTER_MAP_INTERVAL`]). The show is
/// queued on the GTK main loop, so the frame is judged once the palette is mapped, not as the show
/// is requested: judged before the map, a palette that then maps at its pin's clamp with no Moved
/// event would stay there. GTK reports the requested position first, and the window manager's
/// placement may come much later, so the looks go on for as long as the pin lives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AfterMapStep {
    /// Mapped: judge the frame now ([`MapPins::mapped_look`]), and look again after
    /// [`AFTER_MAP_INTERVAL`] while the pin lives.
    Check,
    /// Not mapped yet: look again after [`AFTER_MAP_INTERVAL`].
    Wait,
    /// No pin left to hold, the palette was hidden again after a look saw it mapped, or the map
    /// did not come within [`AFTER_MAP_WAIT`]: stop looking.
    Stop,
}

/// What one run of looks at a palette just shown again remembers from look to look.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct AfterMapLooks {
    /// Whether a look of this run has seen the palette mapped.
    mapped: bool,
    /// The frame the previous look saw.
    previous: Option<Pixels>,
    /// The frame last judged, until the frame moves.
    judged: Option<Pixels>,
}

impl AfterMapLooks {
    /// Whether a look of this run has seen the palette mapped.
    pub(crate) fn seen_mapped(&self) -> bool {
        self.mapped
    }
}

/// The decision behind each look: `pinned` is whether the palette still has a live pin, `mapped`
/// whether it is mapped (and visible), `seen_mapped` whether an earlier look of the same run saw
/// it mapped, and `elapsed` the time since the show.
pub(crate) fn after_map_step(
    pinned: bool,
    mapped: bool,
    seen_mapped: bool,
    elapsed: Duration,
) -> AfterMapStep {
    if !pinned {
        AfterMapStep::Stop
    } else if mapped {
        AfterMapStep::Check
    } else if seen_mapped || elapsed >= AFTER_MAP_WAIT {
        AfterMapStep::Stop
    } else {
        AfterMapStep::Wait
    }
}

/// The outer frame a window will have once its inner size is `inner`: its decorations (the
/// difference between `outer` and `current_inner`, the frame it has now) stay as they are.
pub(crate) fn outer_size_for_inner(
    outer: (u32, u32),
    current_inner: (u32, u32),
    inner: (u32, u32),
) -> (i32, i32) {
    let axis = |outer: u32, current: u32, inner: u32| {
        let value = i64::from(inner) + i64::from(outer) - i64::from(current);
        i32::try_from(value.max(0)).unwrap_or(i32::MAX)
    };
    (
        axis(outer.0, current_inner.0, inner.0),
        axis(outer.1, current_inner.1, inner.1),
    )
}

static PINS: LazyLock<Mutex<MapPins>> = LazyLock::new(Default::default);

pub(crate) fn with_pins<T>(task: impl FnOnce(&mut MapPins) -> T) -> T {
    task(&mut PINS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: &str = "toolset-core-main";
    /// The Linux VM: one 1680 x 1050 screen with a 44-px panel at the bottom.
    const SCREEN: [WorkArea; 1] = [WorkArea {
        x: 0,
        y: 0,
        width: 1680,
        height: 1006,
    }];
    /// Main's outer frame: 1311 x 80.
    const MAIN_SIZE: (i32, i32) = (1311, 80);

    fn reachable(_: (i32, i32)) -> bool {
        true
    }

    fn unreachable(_: (i32, i32)) -> bool {
        false
    }

    fn vm() -> Layout<'static> {
        Layout {
            size: MAIN_SIZE,
            work_areas: &SCREEN,
            title_reachable: &reachable,
        }
    }

    /// Two monitors side by side: the VM's screen, and a 1920 x 1080 one to its right.
    const TWO: [WorkArea; 2] = [
        SCREEN[0],
        WorkArea {
            x: 1680,
            y: 0,
            width: 1920,
            height: 1080,
        },
    ];

    #[test]
    fn the_predicted_clamp_moves_only_the_axis_that_overhung() {
        // 450 + 1311 overhangs the right edge by 81 px; y stays.
        assert_eq!(
            predicted_clamp((450, 315), MAIN_SIZE, &SCREEN),
            Some((369, 315))
        );
        // Off the left edge, and below the panel.
        assert_eq!(
            predicted_clamp((-40, 990), MAIN_SIZE, &SCREEN),
            Some((0, 926))
        );
        // A frame wider than the work area starts at its left edge.
        assert_eq!(
            predicted_clamp((200, 10), (2000, 80), &SCREEN),
            Some((0, 10))
        );
        // Inside: no clamp moves it.
        assert_eq!(predicted_clamp((100, 100), MAIN_SIZE, &TWO), None);
        // Touching no work area at all: nothing to clamp into.
        assert_eq!(predicted_clamp((5000, 100), MAIN_SIZE, &TWO), None);
        // Straddling two monitors: only the one it overlaps most (680 px of the left one against
        // 631 of the right) is where the window manager keeps it.
        assert_eq!(
            predicted_clamp((1000, 100), MAIN_SIZE, &TWO),
            Some((369, 100))
        );
        assert_eq!(
            predicted_clamp((1400, 100), MAIN_SIZE, &TWO),
            Some((1680, 100))
        );
    }

    #[test]
    fn a_window_manager_clamp_after_a_dialog_is_moved_back_and_never_saved() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        // GTK reports the requested position as it maps the window.
        assert_eq!(
            pins.moved(MAIN, (450, 315), &vm(), now),
            MovedDecision::AtPin
        );
        // KWin keeps the whole 1311-px frame on the 1680-px screen; within 2 px still counts.
        assert_eq!(
            pins.moved(MAIN, (371, 314), &vm(), now + Duration::from_millis(20)),
            MovedDecision::Reassert((450, 315))
        );
        // The move back lands; the pin is done.
        assert_eq!(
            pins.moved(MAIN, (450, 315), &vm(), now + Duration::from_millis(40)),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, now), None);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now + Duration::from_millis(60)),
            MovedDecision::Unpinned
        );
    }

    #[test]
    fn a_window_manager_move_by_the_user_ends_the_pin_and_is_saved() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        // Alt-drag right after the dialog: same x as the clamp, another y.
        assert_eq!(
            pins.moved(MAIN, (369, 500), &vm(), now + Duration::from_millis(300)),
            MovedDecision::Moved
        );
        assert_eq!(pins.target(MAIN, now), None);
        // Window Operations ▸ Move a little further than the rounding slack.
        pins.pin(MAIN, (450, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (366, 315), &vm(), now),
            MovedDecision::Moved
        );
        // A palette fully inside the work area has no clamp at all: any move is the user's.
        pins.pin(MAIN, (100, 100), None, now);
        assert_eq!(
            pins.moved(MAIN, (100, 400), &vm(), now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn a_window_manager_that_refuses_the_move_back_keeps_the_saved_position() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        for _ in 0..MAX_CORRECTIONS {
            assert_eq!(
                pins.moved(MAIN, (369, 315), &vm(), now),
                MovedDecision::Reassert((450, 315))
            );
        }
        // No endless fight: the position is neither saved nor moved again during the pin or after
        // it.
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Hold((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now + PIN_DURATION),
            MovedDecision::LateClamp((450, 315))
        );
        assert_eq!(pins.target(MAIN, now), None);
    }

    #[test]
    fn a_pin_whose_title_became_unreachable_is_dropped_instead_of_corrected() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        let layout = Layout {
            title_reachable: &unreachable,
            ..vm()
        };
        assert_eq!(
            pins.moved(MAIN, (369, 315), &layout, now),
            MovedDecision::Unreachable((450, 315))
        );
        assert_eq!(pins.target(MAIN, now), None);
    }

    #[test]
    fn a_pin_that_no_window_manager_disturbs_expires_by_itself() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (451, 314), &vm(), now),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, now), Some((450, 315)));
        // After expiry the clamp is still not saved; a move elsewhere is the user's.
        let later = now + PIN_DURATION + Duration::from_millis(1);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), later),
            MovedDecision::LateClamp((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (300, 400), &vm(), later),
            MovedDecision::Unpinned
        );
        assert_eq!(pins.target(MAIN, later), None);
    }

    #[test]
    fn expired_pins_are_pruned_on_every_decision() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin("toolset-core-rings", (10, 10), None, now);
        let later = now + PIN_DURATION;
        // A decision about another palette drops the expired pin too.
        assert_eq!(
            pins.moved(MAIN, (1, 1), &vm(), later),
            MovedDecision::Unpinned
        );
        assert!(pins.pins.is_empty());
        pins.pin("toolset-core-rings", (10, 10), None, now);
        pins.pin(MAIN, (450, 315), None, later);
        assert_eq!(pins.pins.len(), 1);
        pins.pin("toolset-core-rings", (10, 10), None, now);
        pins.moved_by_chemdraft(MAIN, (0, 315), None, later);
        assert_eq!(pins.pins.len(), 1);
        pins.pin("toolset-core-rings", (10, 10), None, now);
        assert_eq!(pins.target(MAIN, later), Some((0, 315)));
        assert_eq!(pins.pins.len(), 1);
    }

    #[test]
    fn a_content_fit_with_no_live_pin_only_decides_what_is_saved() {
        let now = Instant::now();
        let wide = (1959, 80);
        let layout = |size| Layout {
            size,
            work_areas: &SCREEN,
            title_reachable: &reachable,
        };
        // A live pin: the fit retargets it as before, and the call changes nothing.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (0, 315), Some(MAIN_SIZE), now);
        pins.moved_by_chemdraft(MAIN, (-279, 315), Some(wide), now);
        pins.fit_moved_unpinned(
            MAIN,
            (0, 315),
            Some(MAIN_SIZE),
            (-279, 315),
            Some(wide),
            now,
        );
        assert!(pins.expired.is_empty());
        assert_eq!(pins.target(MAIN, now), Some((-279, 315)));
        // A fit in place records nothing.
        let mut pins = MapPins::default();
        pins.fit_moved_unpinned(
            MAIN,
            (450, 315),
            Some(MAIN_SIZE),
            (450, 315),
            Some(wide),
            now,
        );
        assert!(pins.expired.is_empty());
        // A move that keeps the frame: a report at the spot it left is a move like any other.
        let mut pins = MapPins::default();
        pins.fit_moved_unpinned(
            MAIN,
            (450, 315),
            Some(MAIN_SIZE),
            (369, 315),
            Some(MAIN_SIZE),
            now,
        );
        assert_eq!(
            pins.moved(MAIN, (450, 315), &layout(MAIN_SIZE), now),
            MovedDecision::Unpinned
        );
        assert_eq!(pins.expired_pin(MAIN, now), None);
        // A new frame: the late report of the old one is withheld and changes nothing, and no pin
        // starts.
        let mut pins = MapPins::default();
        pins.fit_moved_unpinned(
            MAIN,
            (0, 315),
            Some(MAIN_SIZE),
            (-279, 315),
            Some(wide),
            now,
        );
        assert_eq!(
            pins.moved(MAIN, (0, 315), &layout(MAIN_SIZE), now),
            MovedDecision::LateClamp((-279, 315))
        );
        assert_eq!(pins.target(MAIN, now), None);
        // A hide or close in the memory keeps the target (the palette may still be at that spot).
        assert!(pins.keeps_position(MAIN, now));
        // ... until the memory ends.
        let later = now + EXPIRED_PIN_MEMORY;
        assert!(!pins.keeps_position(MAIN, later));
        assert_eq!(
            pins.moved(MAIN, (0, 315), &layout(MAIN_SIZE), later),
            MovedDecision::Unpinned
        );
    }

    #[test]
    fn a_content_fit_that_moves_a_pixel_or_two_with_no_live_pin_is_recorded() {
        let now = Instant::now();
        let fitted = (1200, 80);
        let layout = |size| Layout {
            size,
            work_areas: &SCREEN,
            title_reachable: &reachable,
        };
        let fit = || {
            let mut pins = MapPins::default();
            pins.fit_moved_unpinned(
                MAIN,
                (450, 315),
                Some(MAIN_SIZE),
                (449, 315),
                Some(fitted),
                now,
            );
            pins
        };
        // A late report of the old frame at the spot the fit left is withheld, even when it is
        // also within the target's rounding slack, as long as it is nearer the spot it left.
        for at in [(450, 315), (451, 315)] {
            let mut pins = fit();
            assert_eq!(
                pins.moved(MAIN, at, &layout(MAIN_SIZE), now),
                MovedDecision::LateClamp((449, 315))
            );
            assert!(pins.keeps_position(MAIN, now));
            assert_eq!(
                pins.position_to_keep(MAIN, Some(at), Some(&layout(MAIN_SIZE)), now),
                Some((449, 315))
            );
        }
        // Nearer the target, it is the target.
        let mut pins = fit();
        assert_eq!(
            pins.moved(MAIN, (448, 315), &layout(MAIN_SIZE), now),
            MovedDecision::Unpinned
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((448, 315)), Some(&layout(MAIN_SIZE)), now),
            Some((448, 315))
        );
        // The fit's move landing is saved as usual and leaves the record.
        let mut pins = fit();
        assert_eq!(
            pins.moved(MAIN, (449, 315), &layout(fitted), now),
            MovedDecision::Unpinned
        );
        assert_eq!(
            pins.moved(MAIN, (450, 315), &layout(MAIN_SIZE), now),
            MovedDecision::LateClamp((449, 315))
        );
        // Nothing moves and no pin starts.
        assert_eq!(pins.target(MAIN, now), None);
        assert_eq!(
            pins.correction_due(MAIN, (450, 315), &layout(MAIN_SIZE), now),
            None
        );
    }

    #[test]
    fn closing_or_hiding_a_pinned_palette_keeps_the_pin_not_the_clamp() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        // Unpinned: the live frame.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now),
            Some((369, 315))
        );
        assert_eq!(pins.position_to_keep(MAIN, None, Some(&vm()), now), None);
        // Closed (or hidden by a second dialog) before the move back landed.
        pins.pin(MAIN, (450, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now),
            Some((450, 315))
        );
        assert_eq!(
            pins.position_to_keep(MAIN, None, Some(&vm()), now),
            Some((450, 315))
        );
        // Once the pin has expired, the live frame again.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now + PIN_DURATION),
            Some((369, 315))
        );
    }

    #[test]
    fn chemdraft_moves_retarget_the_pin_and_a_drag_ends_it() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        // Unpinned palettes are untouched by ChemDraft's own moves.
        pins.moved_by_chemdraft(MAIN, (0, 315), None, now);
        assert_eq!(pins.target(MAIN, now), None);
        assert_eq!(
            pins.moved(MAIN, (0, 315), &vm(), now),
            MovedDecision::Unpinned
        );

        pins.pin(MAIN, (450, 315), None, now);
        pins.moved_by_chemdraft(MAIN, (300, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (300, 315), &vm(), now),
            MovedDecision::AtPin
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Superseded
        );
        pins.forget(MAIN);
        assert_eq!(
            pins.moved(MAIN, (700, 20), &vm(), now),
            MovedDecision::Unpinned
        );
        // Other palettes keep their own pins.
        pins.pin("toolset-core-rings", (10, 10), None, now);
        pins.forget(MAIN);
        assert_eq!(pins.target("toolset-core-rings", now), Some((10, 10)));
    }

    #[test]
    fn a_grip_drag_ends_a_dialog_restore_pin_at_once() {
        let restored = Instant::now();
        let at = |ms: u64| restored + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        // The page-size prompt ends: Main is pinned at its pre-hide position and shown again.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), restored);
        assert!(pins.mark_dialog_restore(MAIN, restored));
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), at(100)),
            MovedDecision::Reassert((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (450, 315), &vm(), at(150)),
            MovedDecision::AtPin
        );
        // The user grabs the grip rail (window_drag::start) before a late placement arrives.
        pins.forget(MAIN);
        assert_eq!(pins.target(MAIN, at(200)), None);
        // The drag's moves are the user's: no look moves it back, and they are saved as usual.
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, (184, 463), &mut looks, at(250)));
        assert_eq!(pins.correction_due(MAIN, (184, 463), &vm(), at(250)), None);
        assert_eq!(
            pins.position_to_keep(MAIN, Some((184, 463)), Some(&vm()), at(250)),
            Some((184, 463))
        );
        assert_eq!(
            pins.moved(MAIN, (184, 463), &vm(), at(300)),
            MovedDecision::Unpinned
        );
        // A later restore pins afresh; that earlier drag does not block it.
        let again = at(2000);
        pins.pin(MAIN, (184, 463), Some(MAIN_SIZE), again);
        assert!(pins.mark_dialog_restore(MAIN, again));
        assert_eq!(
            pins.moved(MAIN, (600, 200), &vm(), again),
            MovedDecision::Reassert((184, 463))
        );
        // Other palettes' drags do not end it.
        pins.forget("toolset-core-rings");
        assert_eq!(pins.target(MAIN, again), Some((184, 463)));
    }

    #[test]
    fn a_correction_to_a_superseded_target_is_neither_saved_nor_corrected() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        // KWin clamps; ChemDraft sends a move back to 450.
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        // A content fit then puts the palette at 100 (a narrower frame).
        pins.moved_by_chemdraft(MAIN, (100, 315), None, now);
        let narrower = Layout {
            size: (900, 80),
            ..vm()
        };
        // The move back to 450 lands late: ignored, and the fit's own move follows.
        assert_eq!(
            pins.moved(MAIN, (450, 315), &narrower, now),
            MovedDecision::Superseded
        );
        assert_eq!(pins.target(MAIN, now), Some((100, 315)));
        assert_eq!(
            pins.moved(MAIN, (100, 315), &narrower, now),
            MovedDecision::AtPin
        );
        // The new target starts with its own moves back: the count was reset.
        pins.moved_by_chemdraft(MAIN, (1000, 315), None, now);
        for _ in 0..MAX_CORRECTIONS {
            assert_eq!(
                pins.moved(MAIN, (780, 315), &narrower, now),
                MovedDecision::Reassert((1000, 315))
            );
        }
        assert_eq!(
            pins.moved(MAIN, (780, 315), &narrower, now),
            MovedDecision::Hold((1000, 315))
        );
        // A real move elsewhere still ends the pin.
        assert_eq!(
            pins.moved(MAIN, (500, 600), &narrower, now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn a_late_clamp_of_a_superseded_target_is_judged_with_the_frame_it_had() {
        let now = Instant::now();
        let narrower = Layout {
            size: (900, 80),
            ..vm()
        };
        // The 1311-px frame pinned at 450 is clamped to 369; a fit then narrows it to 900 px and
        // puts it at 700. A late Moved at the old clamp is neither saved nor the user's.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        pins.moved_by_chemdraft(MAIN, (700, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &narrower, now),
            MovedDecision::Superseded
        );
        assert_eq!(pins.target(MAIN, now), Some((700, 315)));
        // The same when the fit came before any Moved event: the pin's own size is used.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.moved_by_chemdraft(MAIN, (700, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &narrower, now),
            MovedDecision::Superseded
        );
        assert_eq!(pins.target(MAIN, now), Some((700, 315)));
    }

    #[test]
    fn each_superseded_target_keeps_the_frame_it_was_moved_with() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        // A recovery moves the 1100-px frame to 700 (its clamp would be 1680 - 1100 = 580), then a
        // fit narrows it to 700 px at 900, both before any Moved event.
        pins.moved_by_chemdraft(MAIN, (700, 315), Some((1100, 80)), now);
        pins.moved_by_chemdraft(MAIN, (900, 315), Some((700, 80)), now);
        let fitted = Layout {
            size: (700, 80),
            ..vm()
        };
        // A late clamp of the 700 target is judged with its 1100-px frame: ignored, not saved.
        assert_eq!(
            pins.moved(MAIN, (580, 315), &fitted, now),
            MovedDecision::Superseded
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((580, 315)), Some(&fitted), now),
            Some((900, 315))
        );
        // The first target's clamp still uses its own 1311-px frame.
        assert_eq!(
            pins.moved(MAIN, (369, 315), &fitted, now),
            MovedDecision::Superseded
        );
        assert_eq!(pins.target(MAIN, now), Some((900, 315)));
        // A real move elsewhere still ends the pin.
        assert_eq!(
            pins.moved(MAIN, (575, 315), &fitted, now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn a_resize_in_place_gives_the_target_its_new_frame_without_moving_it() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        // Unpinned palettes are untouched.
        pins.resized_by_chemdraft(MAIN, (900, 80), now);
        assert_eq!(pins.target(MAIN, now), None);
        // The 1311-px frame pinned at 450 is fitted in place to 1250 px, then retargeted to 700.
        // On the 1680-px work area: 450 + 1311 = 1761 overhangs, clamp 1680 - 1311 = 369;
        // 450 + 1250 = 1700 still overhangs, clamp 1680 - 1250 = 430 (not within 2 px of 450 or
        // 369). The new 700-px frame at 700 ends at 1400 and fits, so it has no clamp.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1250, 80), now);
        assert_eq!(pins.target(MAIN, now), Some((450, 315)));
        pins.moved_by_chemdraft(MAIN, (700, 315), None, now);
        let narrower = Layout {
            size: (700, 80),
            ..vm()
        };
        // A late clamp of 450 is predicted with every frame it had: the 1250-px one (430), and
        // the 1311-px one it was mapped with (369).
        assert_eq!(
            pins.moved(MAIN, (430, 315), &narrower, now),
            MovedDecision::Superseded
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &narrower, now),
            MovedDecision::Superseded
        );
        // Anywhere else is a real move.
        assert_eq!(
            pins.moved(MAIN, (400, 315), &narrower, now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn a_clamp_of_the_mapped_frame_reported_after_a_resize_in_place_is_still_its_clamp() {
        // The 1311-px frame pinned at 450 is clamped to 1680 - 1311 = 369 as it maps, and a
        // content fit shrinks it in place to 1200 px before that clamp's Moved event is handled.
        // At 1200 px the target fits (450 + 1200 = 1650), so the current frame alone predicts no
        // clamp; the Moved event the resize produces at 369 must still not end the pin.
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1200, 80), now);
        let fitted = Layout {
            size: (1200, 80),
            ..vm()
        };
        assert_eq!(predicted_clamp((450, 315), (1200, 80), &SCREEN), None);
        // Closing or hiding now keeps the pin, not the clamp.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&fitted), now),
            Some((450, 315))
        );
        // A palette shown at that clamp is moved back at once, and the Moved event at the clamp
        // is the window manager's placement: moved back, never saved.
        assert_eq!(
            pins.correction_due(MAIN, (369, 315), &fitted, now),
            Some((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &fitted, now + Duration::from_millis(20)),
            MovedDecision::Reassert((450, 315))
        );
        assert_eq!(pins.target(MAIN, now), Some((450, 315)));
        // The move back lands with the fitted frame; the pin is done.
        assert_eq!(
            pins.moved(MAIN, (450, 315), &fitted, now + Duration::from_millis(40)),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, now), None);

        // A real move elsewhere during such a pin still ends it.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1200, 80), now);
        assert_eq!(
            pins.moved(MAIN, (300, 315), &fitted, now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn a_palette_just_shown_is_judged_once_it_is_mapped() {
        let soon = AFTER_MAP_INTERVAL;
        // The show is still queued: look again.
        assert_eq!(after_map_step(true, false, false, soon), AfterMapStep::Wait);
        assert_eq!(
            after_map_step(true, false, false, Duration::ZERO),
            AfterMapStep::Wait
        );
        // Mapped: judge now, even at the last look.
        assert_eq!(after_map_step(true, true, false, soon), AfterMapStep::Check);
        assert_eq!(
            after_map_step(true, true, false, AFTER_MAP_WAIT),
            AfterMapStep::Check
        );
        // Never mapped in time, or the pin is gone (expired, dragged, closed): stop.
        assert_eq!(
            after_map_step(true, false, false, AFTER_MAP_WAIT),
            AfterMapStep::Stop
        );
        assert_eq!(after_map_step(false, true, false, soon), AfterMapStep::Stop);
        assert_eq!(
            after_map_step(false, false, false, soon),
            AfterMapStep::Stop
        );
    }

    #[test]
    fn the_looks_after_the_map_go_on_while_the_pin_lives() {
        // Seen mapped once: keep checking long after the map wait, for as long as the pin lives.
        let late = PIN_DURATION;
        assert_eq!(after_map_step(true, true, true, late), AfterMapStep::Check);
        // Hidden again (another dialog): this run stops; the next show starts its own.
        assert_eq!(
            after_map_step(true, false, true, AFTER_MAP_INTERVAL),
            AfterMapStep::Stop
        );
        // The pin ended: stop.
        assert_eq!(after_map_step(false, true, true, late), AfterMapStep::Stop);
    }

    /// The Linux VM, 1.2.3: Main at its natural width (1423 x 86) left overhanging the left edge.
    const OVERHANG: (i32, i32) = (-143, 159);
    const NATURAL_MAIN: (i32, i32) = (1423, 86);

    fn natural_main() -> Layout<'static> {
        Layout {
            size: NATURAL_MAIN,
            ..vm()
        }
    }

    #[test]
    fn a_window_manager_clamp_reported_after_a_busy_second_is_still_moved_back() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        // KWin keeps the frame inside the work area on the left edge.
        assert_eq!(
            predicted_clamp(OVERHANG, NATURAL_MAIN, &SCREEN),
            Some((0, 159))
        );
        // The main thread was busy after the page-size question: the Moved event for the clamp is
        // handled 1.6 s after the pin, later than the 1.5-s pin lasted. It is still the map's.
        let late = now + Duration::from_millis(1600);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), late),
            MovedDecision::Reassert(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&natural_main()), late),
            Some(OVERHANG)
        );
    }

    /// A late placement that is neither the pin target nor its clamp (a window manager centering
    /// or cascading the palette it just mapped again, or a move it makes for an Alt-drag).
    const LATE: (i32, i32) = (200, 300);

    #[test]
    fn a_late_placement_after_a_dialog_restore_is_still_moved_back() {
        let now = Instant::now();
        let at = |ms: u64| now + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        // restore_utility_labels marks the pin of a palette kept at its pre-hide frame.
        assert!(pins.mark_dialog_restore(MAIN, now));
        // First mapped look: GTK reports the target.
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, at(50)));
        // KWin's predicted clamp, moved back, and the move back lands.
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), at(100)),
            MovedDecision::Reassert(OVERHANG)
        );
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), at(150)),
            MovedDecision::AtPin
        );
        // The pin still owns the position after the return.
        assert_eq!(pins.target(MAIN, at(150)), Some(OVERHANG));
        // 1.6 s later the window manager reports another position: still the map's placement.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(1600)),
            MovedDecision::Reassert(OVERHANG)
        );
        // A hide or close before the move back lands keeps the pre-hide position.
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&natural_main()), at(1610)),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, None, Some(&natural_main()), at(1610)),
            Some(OVERHANG)
        );
        // That move back lands too, and the pin still holds for the rest of its time.
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), at(1650)),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, at(1650)), Some(OVERHANG));
    }

    #[test]
    fn a_stable_late_placement_after_a_dialog_restore_is_moved_back_with_no_moved_event() {
        let now = Instant::now();
        let at = |ms: u64| now + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, at(50)));
        // The window manager centers the palette late and reports no move: the looks catch it once
        // it stays put.
        assert!(!pins.mapped_look(MAIN, LATE, &mut looks, at(1600)));
        assert!(pins.mapped_look(MAIN, LATE, &mut looks, at(1650)));
        assert_eq!(
            pins.correction_due(MAIN, LATE, &natural_main(), at(1650)),
            Some(OVERHANG)
        );
        // Sent once for that position, and a hide or close before it lands keeps the pre-hide
        // position.
        assert_eq!(
            pins.correction_due(MAIN, LATE, &natural_main(), at(1700)),
            None
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&natural_main()), at(1700)),
            Some(OVERHANG)
        );
        // A late Moved event for the same position is held without spending the last move back.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(1710)),
            MovedDecision::Hold(OVERHANG)
        );
        // The move back lands and only a look sees it. Placed at the same point again, the
        // palette still gets the pin's last move back.
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, at(1750)));
        assert_eq!(pins.target(MAIN, at(1750)), Some(OVERHANG));
        assert!(!pins.mapped_look(MAIN, LATE, &mut looks, at(1800)));
        assert!(pins.mapped_look(MAIN, LATE, &mut looks, at(1850)));
        assert_eq!(
            pins.correction_due(MAIN, LATE, &natural_main(), at(1850)),
            Some(OVERHANG)
        );
    }

    #[test]
    fn a_dialog_restore_pin_moves_back_a_second_placement_at_the_same_point() {
        let now = Instant::now();
        let at = |ms: u64| now + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(100)),
            MovedDecision::Reassert(OVERHANG)
        );
        // The same position reported again before the move back lands: no second move back.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(120)),
            MovedDecision::Hold(OVERHANG)
        );
        // The move back lands with no Moved event; a poll sees the palette at its target.
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, at(200)));
        // Displaced to the same point again: a new placement, moved back with the last correction.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(1600)),
            MovedDecision::Reassert(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&natural_main()), at(1600)),
            Some(OVERHANG)
        );
    }

    #[test]
    fn a_dialog_restore_pin_holds_once_its_moves_back_are_spent() {
        let now = Instant::now();
        let at = |ms: u64| now + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        for (moved, landed) in [(100, 150), (1600, 1650)] {
            assert_eq!(
                pins.moved(MAIN, LATE, &natural_main(), at(moved)),
                MovedDecision::Reassert(OVERHANG)
            );
            assert_eq!(
                pins.moved(MAIN, OVERHANG, &natural_main(), at(landed)),
                MovedDecision::AtPin
            );
        }
        // Landing at the target never refills the budget: a third placement is held, not moved,
        // by the Moved event and by the looks alike, and never saved.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(2000)),
            MovedDecision::Hold(OVERHANG)
        );
        assert_eq!(
            pins.correction_due(MAIN, LATE, &natural_main(), at(2050)),
            None
        );
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), at(2100)),
            MovedDecision::Hold(OVERHANG)
        );
        assert_eq!(
            pins.correction_due(MAIN, (300, 400), &natural_main(), at(2150)),
            None
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&natural_main()), at(2200)),
            Some(OVERHANG)
        );
    }

    #[test]
    fn a_dialog_restore_pin_whose_target_is_unreachable_leaves_the_placement() {
        let now = Instant::now();
        let layout = Layout {
            title_reachable: &unreachable,
            ..natural_main()
        };
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        // A hide or close with no Moved event yet: the live frame, not the unreachable target.
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&layout), now),
            Some(LATE)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&layout), now),
            Some((0, 159))
        );
        // No move back from a look, and the Moved event gives the pin up.
        assert_eq!(pins.correction_due(MAIN, LATE, &layout, now), None);
        assert_eq!(
            pins.moved(MAIN, LATE, &layout, now),
            MovedDecision::Unreachable(OVERHANG)
        );
        assert_eq!(pins.target(MAIN, now), None);
    }

    #[test]
    fn a_dialog_restore_pin_expires_five_seconds_after_the_map() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        let mapped = now + Duration::from_millis(50);
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, mapped));
        let end = mapped + PIN_DURATION;
        // Just inside the hold: still the map's.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), end - Duration::from_millis(1)),
            MovedDecision::Reassert(OVERHANG)
        );
        // At the boundary the pin is gone: a move is handled, and saved, as usual.
        assert_eq!(pins.target(MAIN, end), None);
        assert_eq!(
            pins.position_to_keep(MAIN, Some((300, 400)), Some(&natural_main()), end),
            Some((300, 400))
        );
        assert_eq!(
            pins.moved(MAIN, (300, 400), &natural_main(), end),
            MovedDecision::Unpinned
        );
        assert_eq!(
            pins.correction_due(MAIN, (300, 400), &natural_main(), end),
            None
        );
    }

    #[test]
    fn a_dialog_restore_pin_keeps_the_target_and_superseded_target_rules() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        // ChemDraft moves the palette itself (a content fit): the old target is superseded.
        pins.moved_by_chemdraft(MAIN, (-100, 159), Some(NATURAL_MAIN), now);
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), now),
            MovedDecision::Superseded
        );
        assert_eq!(
            pins.correction_due(MAIN, OVERHANG, &natural_main(), now),
            None
        );
        assert_eq!(
            pins.moved(MAIN, (-100, 159), &natural_main(), now),
            MovedDecision::AtPin
        );
        // Still a dialog restore at the new target.
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), now),
            MovedDecision::Reassert((-100, 159))
        );
    }

    #[test]
    fn an_ordinary_pin_still_ends_at_a_late_move_elsewhere() {
        let now = Instant::now();
        let at = |ms: u64| now + Duration::from_millis(ms);
        let mut pins = MapPins::default();
        // Only a live pin can be marked.
        assert!(!pins.mark_dialog_restore(MAIN, now));
        // A reopen or creation pin: the landed move back ends it, and a later move is the user's.
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), at(100)),
            MovedDecision::Reassert(OVERHANG)
        );
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), at(150)),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, at(150)), None);
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), at(1600)),
            MovedDecision::Unpinned
        );
        // Before any move back, a move elsewhere ends it, and a look leaves it alone.
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert_eq!(pins.correction_due(MAIN, LATE, &natural_main(), now), None);
        assert_eq!(
            pins.position_to_keep(MAIN, Some(LATE), Some(&natural_main()), now),
            Some(LATE)
        );
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), now),
            MovedDecision::Moved
        );
    }

    #[test]
    fn the_pin_clock_starts_when_a_look_first_sees_the_palette_mapped() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        // The map is seen only 3 s after the pin (a slow show); GTK still reports the target.
        let mapped = now + Duration::from_secs(3);
        let mut looks = AfterMapLooks::default();
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, mapped));
        assert!(looks.seen_mapped());
        // KWin's clamp is handled after the pin's first PIN_DURATION, within the one from the map.
        let late = now + PIN_DURATION + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), late),
            MovedDecision::Reassert(OVERHANG)
        );
        // Later looks do not start the clock again: the pin still ends PIN_DURATION after the map.
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, late));
        assert_eq!(pins.target(MAIN, mapped + PIN_DURATION), None);
        // The clamp reported after the hold is a late clamp: neither saved nor moved.
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), mapped + PIN_DURATION),
            MovedDecision::LateClamp(OVERHANG)
        );
    }

    #[test]
    fn a_look_judges_a_new_position_only_once_it_stays_put() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        let mut looks = AfterMapLooks::default();
        let at = |ms: u64| now + Duration::from_millis(ms);
        // First look: GTK still reports the target. Nothing to judge.
        assert!(!pins.mapped_look(MAIN, OVERHANG, &mut looks, at(50)));
        // KWin's clamp appears: its Moved event gets the first turn.
        assert!(!pins.mapped_look(MAIN, (0, 159), &mut looks, at(100)));
        // Still there at the next look: judge it, once.
        assert!(pins.mapped_look(MAIN, (0, 159), &mut looks, at(150)));
        assert!(!pins.mapped_look(MAIN, (0, 159), &mut looks, at(200)));
        // A run's first look judges at once: a palette mapped at its old clamp may get no Moved.
        let mut fresh = AfterMapLooks::default();
        assert!(pins.mapped_look(MAIN, (0, 159), &mut fresh, at(250)));
        // No pin, nothing to judge.
        let mut other = AfterMapLooks::default();
        assert!(!pins.mapped_look("toolset-core-rings", (0, 0), &mut other, at(250)));
    }

    #[test]
    fn a_look_does_not_send_a_second_move_back_for_a_clamp_already_answered() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        // The Moved event for KWin's clamp is moved back.
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), now),
            MovedDecision::Reassert(OVERHANG)
        );
        // A look before that move back lands finds the frame still at the clamp: no second one.
        assert_eq!(
            pins.correction_due(MAIN, (0, 159), &natural_main(), now),
            None
        );
        // So KWin clamping once more still gets its own move back rather than being left there.
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), now),
            MovedDecision::Reassert(OVERHANG)
        );
        // A move back a look sent first is not repeated by the next look either.
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert_eq!(
            pins.correction_due(MAIN, (0, 159), &natural_main(), now),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.correction_due(MAIN, (0, 159), &natural_main(), now),
            None
        );
        // A new target ChemDraft moves the palette to starts with nothing answered.
        pins.moved_by_chemdraft(MAIN, (-100, 159), Some(NATURAL_MAIN), now);
        assert_eq!(
            pins.correction_due(MAIN, (0, 159), &natural_main(), now),
            Some((-100, 159))
        );
    }

    #[test]
    fn a_pin_that_expired_by_itself_is_remembered_briefly_for_the_log() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert_eq!(pins.expired_pin(MAIN, now), None);
        let late = now + PIN_DURATION + Duration::from_millis(250);
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), late),
            MovedDecision::Unpinned
        );
        assert_eq!(
            pins.expired_pin(MAIN, late),
            Some((OVERHANG, Duration::from_millis(250)))
        );
        // Forgotten after a while, and at once by a new pin or a drag.
        assert_eq!(
            pins.expired_pin(MAIN, now + PIN_DURATION + EXPIRED_PIN_MEMORY),
            None
        );
        pins.pin(MAIN, OVERHANG, None, late);
        assert_eq!(pins.expired_pin(MAIN, late), None);
        pins.forget(MAIN);
        assert_eq!(pins.expired_pin(MAIN, late + PIN_DURATION), None);
        // A pin a user move ended did not expire.
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert_eq!(
            pins.moved(MAIN, (300, 400), &natural_main(), now),
            MovedDecision::Moved
        );
        assert_eq!(pins.expired_pin(MAIN, late), None);
    }

    /// A dialog-restore pin of Main at its overhang whose palette a look saw mapped 50 ms after the
    /// pin, left to expire by itself: returns when it expired.
    fn expired_after_a_dialog(pins: &mut MapPins, now: Instant) -> Instant {
        pins.pin(MAIN, OVERHANG, Some(NATURAL_MAIN), now);
        assert!(pins.mark_dialog_restore(MAIN, now));
        let mapped = now + Duration::from_millis(50);
        pins.mapped_look(MAIN, OVERHANG, &mut AfterMapLooks::default(), mapped);
        mapped + PIN_DURATION
    }

    /// [`expired_after_a_dialog`], then the late clamp (0, 159) one second after the expiry, held:
    /// returns that time.
    fn held_after_a_dialog(pins: &mut MapPins, now: Instant) -> Instant {
        let t = expired_after_a_dialog(pins, now) + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::LateClamp(OVERHANG)
        );
        t
    }

    /// The late-clamp memory of Main is gone: nothing is kept and nothing is remembered.
    fn assert_ended(pins: &mut MapPins, now: Instant) {
        assert!(!pins.keeps_position(MAIN, now));
        assert_eq!(pins.expired_pin(MAIN, now), None);
    }

    #[test]
    fn a_late_clamp_after_the_hold_is_neither_saved_nor_moved() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        let t = end + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::LateClamp(OVERHANG)
        );
        // No pin comes back, and no move back is sent.
        assert_eq!(pins.target(MAIN, t), None);
        assert_eq!(
            pins.correction_due(MAIN, (0, 159), &natural_main(), t),
            None
        );
        // A hide or close keeps the overhang while the frame is at the clamp or unknown.
        assert!(pins.keeps_position(MAIN, t));
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&natural_main()), t),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, None, Some(&natural_main()), t),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((300, 400)), Some(&natural_main()), t),
            Some((300, 400))
        );
    }

    #[test]
    fn a_second_late_clamp_is_not_saved_either() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        // A minute later the same clamp is still held, with no time limit.
        let minute = t + Duration::from_secs(60);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), minute),
            MovedDecision::LateClamp(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&natural_main()), minute),
            Some(OVERHANG)
        );
        // Within the rounding slack of the held position, but never drifting with it.
        let after = t + Duration::from_secs(61);
        assert_eq!(
            pins.moved(MAIN, (2, 161), &natural_main(), after),
            MovedDecision::LateClamp(OVERHANG)
        );
        assert_eq!(
            pins.moved(MAIN, (4, 159), &natural_main(), after),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, after);
    }

    #[test]
    fn a_grip_drag_after_the_hold_is_saved_even_at_the_clamp() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        assert_eq!(pins.target(MAIN, end), None);
        assert_eq!(
            pins.expired_pin(MAIN, end),
            Some((OVERHANG, Duration::ZERO))
        );
        // The user drags Main by its grip (window_drag::start) onto the clamp.
        pins.forget(MAIN);
        assert_eq!(
            pins.moved(
                MAIN,
                (0, 159),
                &natural_main(),
                end + Duration::from_secs(1)
            ),
            MovedDecision::Unpinned
        );
        // The same once the clamp is held.
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        pins.forget(MAIN);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::Unpinned
        );
        assert!(!pins.keeps_position(MAIN, t));
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&natural_main()), t),
            Some((0, 159))
        );
    }

    #[test]
    fn a_move_elsewhere_after_the_hold_is_saved_and_ends_the_memory() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), t),
            MovedDecision::Unpinned
        );
        // Back at the clamp afterwards is a move like any other.
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, t);
        // Elsewhere before any clamp was held ends the memory too.
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        let t = end + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), t),
            MovedDecision::Unpinned
        );
        assert_eq!(pins.expired_pin(MAIN, t), None);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::Unpinned
        );
    }

    #[test]
    fn a_move_to_the_saved_position_after_the_hold_is_saved_as_usual() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        let at = |s: u64| end + Duration::from_secs(s);
        // At the target: handled as usual, and the memory stays.
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), at(1)),
            MovedDecision::Unpinned
        );
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), at(2)),
            MovedDecision::LateClamp(OVERHANG)
        );
        // Once a clamp is held, the target is a move away from it: saved, and the memory ends.
        assert_eq!(
            pins.moved(MAIN, OVERHANG, &natural_main(), at(3)),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, at(3));
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), at(4)),
            MovedDecision::Unpinned
        );
    }

    #[test]
    fn the_late_clamp_memory_ends_ten_seconds_after_the_pin_expired() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        assert_eq!(
            pins.moved(
                MAIN,
                (0, 159),
                &natural_main(),
                end + EXPIRED_PIN_MEMORY - Duration::from_millis(1)
            ),
            MovedDecision::LateClamp(OVERHANG)
        );
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        let t = end + EXPIRED_PIN_MEMORY;
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::Unpinned
        );
        assert_eq!(pins.expired_pin(MAIN, t), None);
    }

    #[test]
    fn the_late_clamp_memory_ends_at_a_new_pin_a_close_or_an_unreachable_title() {
        let now = Instant::now();
        let fitted = Layout {
            size: (1200, 80),
            ..vm()
        };
        let blocked = Layout {
            title_reachable: &unreachable,
            ..natural_main()
        };
        // A new pin.
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        pins.pin(MAIN, (-100, 159), Some(NATURAL_MAIN), t);
        assert_eq!(pins.expired_pin(MAIN, t), None);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::Reassert((-100, 159))
        );
        // A close at the held clamp records the target, with the clamp and the frame that
        // predicted it, so a reopen after a content fit still moves the clamp back.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        let t = now + PIN_DURATION + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), t),
            MovedDecision::LateClamp((450, 315))
        );
        let kept = pins.position_to_keep(MAIN, Some((369, 315)), Some(&fitted), t);
        assert_eq!(kept, Some((450, 315)));
        pins.close(MAIN, kept);
        assert_ended(&mut pins, t);
        let closed = pins
            .take_closed_pin(MAIN, Some((369, 315)), &fitted)
            .unwrap();
        assert_eq!(closed.position, (450, 315));
        pins.pin(MAIN, closed, Some((1200, 80)), t);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &fitted, t),
            MovedDecision::Reassert((450, 315))
        );
        // A target whose title can no longer be grabbed, held or not.
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &blocked, t),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, t);
        let mut pins = MapPins::default();
        let t = expired_after_a_dialog(&mut pins, now) + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &blocked, t),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, t);
    }

    #[test]
    fn a_palette_closed_at_a_held_clamp_reopens_at_its_target_in_a_changed_work_area() {
        let now = Instant::now();
        let fitted = Layout {
            size: (1200, 80),
            ..vm()
        };
        // The work area grew 10 px: (369, 315) is no longer the target, nor the clamp of the
        // 1311-px frame (379, 315), and the 1200-px frame fits. Only the held clamp recognizes it.
        let wider = [WorkArea {
            width: 1690,
            ..SCREEN[0]
        }];
        let wider_fitted = Layout {
            work_areas: &wider,
            ..fitted
        };
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), None, now);
        let t = now + PIN_DURATION + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), t),
            MovedDecision::LateClamp((450, 315))
        );
        let kept = pins.position_to_keep(MAIN, Some((369, 315)), Some(&fitted), t);
        assert_eq!(kept, Some((450, 315)));
        pins.close(MAIN, kept);
        let closed = pins
            .take_closed_pin(MAIN, Some((369, 315)), &wider_fitted)
            .unwrap();
        assert_eq!(closed.position, (450, 315));
    }

    #[test]
    fn a_held_clamp_closed_while_its_frame_cannot_be_read_reopens_at_its_target() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        // The close could not read the live position: the target is kept, with or without a frame.
        assert!(pins.keeps_position(MAIN, t));
        assert_eq!(pins.position_to_keep(MAIN, None, None, t), Some(OVERHANG));
        let kept = pins.position_to_keep(MAIN, None, Some(&natural_main()), t);
        assert_eq!(kept, Some(OVERHANG));
        pins.close(MAIN, kept);
        assert!(pins.was_closed_while_pinned(MAIN));
        assert_ended(&mut pins, t);
        // The reopen of the hidden window, still at the clamp, starts from the target.
        let closed = pins
            .take_closed_pin(MAIN, Some((0, 159)), &natural_main())
            .unwrap();
        assert_eq!(closed.position, OVERHANG);
    }

    #[test]
    fn a_move_to_the_clamp_of_another_remembered_size_ends_the_hold() {
        let now = Instant::now();
        let fitted = Layout {
            size: (1200, 80),
            ..vm()
        };
        let t = now + PIN_DURATION + Duration::from_secs(1);
        // The 1311-px frame pinned at 450, fitted in place to 1250 px: clamps 369 and 430.
        let resized = |pins: &mut MapPins| {
            pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
            pins.resized_by_chemdraft(MAIN, (1250, 80), now);
        };
        let mut pins = MapPins::default();
        resized(&mut pins);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &fitted, t),
            MovedDecision::LateClamp((450, 315))
        );
        let minute = t + Duration::from_secs(60);
        assert_eq!(
            pins.moved(MAIN, (430, 315), &fitted, minute),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, minute);
        // Either remembered frame predicts a first late clamp.
        let mut pins = MapPins::default();
        resized(&mut pins);
        assert_eq!(
            pins.moved(MAIN, (430, 315), &fitted, t),
            MovedDecision::LateClamp((450, 315))
        );
        // A size only carried over from an earlier target predicts nothing.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (100, 315), Some(MAIN_SIZE), now);
        pins.moved_by_chemdraft(MAIN, (450, 315), None, now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &fitted, t),
            MovedDecision::Unpinned
        );
    }

    #[test]
    fn a_held_clamp_is_judged_by_its_coordinates_without_a_frame_and_at_close() {
        let now = Instant::now();
        let blocked = Layout {
            title_reachable: &unreachable,
            ..natural_main()
        };
        // No frame to judge by: the coordinates alone.
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        assert_eq!(
            pins.position_to_keep(MAIN, Some((1, 158)), None, t),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((300, 400)), None, t),
            Some((300, 400))
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((0, 159)), Some(&blocked), t),
            Some((0, 159))
        );
        assert_eq!(
            pins.moved_without_frame(MAIN, (1, 158), t),
            MovedDecision::LateClamp(OVERHANG)
        );
        assert!(pins.keeps_position(MAIN, t));
        assert_eq!(
            pins.moved_without_frame(MAIN, (300, 400), t),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, t);
        // A first late clamp needs a frame.
        let mut pins = MapPins::default();
        let end = expired_after_a_dialog(&mut pins, now);
        let t = end + Duration::from_secs(1);
        assert_eq!(
            pins.moved_without_frame(MAIN, (0, 159), t),
            MovedDecision::Unpinned
        );
        assert!(pins.expired_pin(MAIN, t).is_some());
        // A real move still queued at the close wins, and leaves no reopen position.
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        let kept = pins.position_to_keep(MAIN, Some((300, 400)), Some(&natural_main()), t);
        assert_eq!(kept, Some((300, 400)));
        assert!(pins.keeps_position(MAIN, t));
        pins.close(MAIN, kept);
        assert!(!pins.was_closed_while_pinned(MAIN));
        assert_ended(&mut pins, t);
        // A tiny overhang: a frame 1 px from the target but 3 px from the held clamp is kept.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (-2, 159), Some(NATURAL_MAIN), now);
        let t = now + PIN_DURATION + Duration::from_secs(1);
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::LateClamp((-2, 159))
        );
        let kept = pins.position_to_keep(MAIN, Some((-3, 159)), Some(&natural_main()), t);
        assert_eq!(kept, Some((-3, 159)));
        pins.close(MAIN, kept);
        assert!(!pins.was_closed_while_pinned(MAIN));
    }

    #[test]
    fn a_chemdraft_move_leaves_the_held_clamp_to_the_moved_event() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        let t = held_after_a_dialog(&mut pins, now);
        pins.moved_by_chemdraft(MAIN, LATE, Some(NATURAL_MAIN), t);
        assert!(pins.keeps_position(MAIN, t));
        assert_eq!(
            pins.position_to_keep(MAIN, Some((1, 158)), None, t),
            Some(OVERHANG)
        );
        pins.resized_by_chemdraft(MAIN, (1200, 86), t);
        assert!(pins.keeps_position(MAIN, t));
        assert_eq!(
            pins.position_to_keep(MAIN, Some((1, 158)), None, t),
            Some(OVERHANG)
        );
        assert_eq!(
            pins.moved(MAIN, (0, 159), &natural_main(), t),
            MovedDecision::LateClamp(OVERHANG)
        );
        assert_eq!(
            pins.moved(MAIN, LATE, &natural_main(), t),
            MovedDecision::Unpinned
        );
        assert_ended(&mut pins, t);
    }

    #[test]
    fn the_outer_frame_after_a_resize_keeps_its_decorations() {
        assert_eq!(
            outer_size_for_inner((1311, 80), (1311, 80), (700, 80)),
            (700, 80)
        );
        assert_eq!(
            outer_size_for_inner((1313, 110), (1311, 80), (700, 60)),
            (702, 90)
        );
    }

    #[test]
    fn only_the_work_area_the_frame_is_placed_in_supplies_the_clamp() {
        let now = Instant::now();
        let two = Layout {
            work_areas: &TWO,
            ..vm()
        };
        let mut pins = MapPins::default();
        pins.pin(MAIN, (1000, 100), Some(MAIN_SIZE), now);
        // KWin keeps the frame in the left work area, which it overlaps most.
        assert_eq!(
            pins.moved(MAIN, (369, 100), &two, now),
            MovedDecision::Reassert((1000, 100))
        );
        // An Alt-drag onto the right monitor's edge is the user's, not another clamp.
        assert_eq!(
            pins.moved(MAIN, (1680, 100), &two, now),
            MovedDecision::Moved
        );
        assert_eq!(pins.target(MAIN, now), None);
    }

    #[test]
    fn a_real_move_still_queued_wins_over_the_pin_when_closing_or_hiding() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        // The clamp, or the target itself: the pin.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now),
            Some((450, 315))
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((451, 315)), Some(&vm()), now),
            Some((450, 315))
        );
        // An Alt-drag whose Moved event has not run yet: the live frame.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((200, 600)), Some(&vm()), now),
            Some((200, 600))
        );
        // Without a layout to judge it by, the pin as before.
        assert_eq!(
            pins.position_to_keep(MAIN, Some((200, 600)), None, now),
            Some((450, 315))
        );
        // A frame still at a target ChemDraft replaced: the newer target.
        pins.moved_by_chemdraft(MAIN, (300, 315), None, now);
        assert_eq!(
            pins.position_to_keep(MAIN, Some((450, 315)), Some(&vm()), now),
            Some((300, 315))
        );
        // Judging it leaves the pin to the Moved event.
        assert_eq!(pins.target(MAIN, now), Some((300, 315)));
    }

    #[test]
    fn an_exact_clamp_of_a_tiny_overhang_is_corrected_not_taken_for_the_pin() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        // 370 + 1311 overhangs the 1680-px screen by one pixel: the clamp is 369, within the
        // target's slack.
        pins.pin(MAIN, (370, 315), Some(MAIN_SIZE), now);
        assert_eq!(
            pins.moved(MAIN, (370, 315), &vm(), now),
            MovedDecision::AtPin
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((370, 315))
        );
        assert_eq!(
            pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now),
            Some((370, 315))
        );
        // The move back lands.
        assert_eq!(
            pins.moved(MAIN, (370, 315), &vm(), now),
            MovedDecision::AtPin
        );
        assert_eq!(pins.target(MAIN, now), None);
    }

    #[test]
    fn a_palette_shown_at_its_old_clamp_is_moved_back_without_waiting_for_a_move() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        // At the target, or somewhere else: nothing is due, and the pin stays.
        assert_eq!(pins.correction_due(MAIN, (450, 315), &vm(), now), None);
        assert_eq!(pins.correction_due(MAIN, (100, 100), &vm(), now), None);
        assert_eq!(pins.target(MAIN, now), Some((450, 315)));
        // At the clamp: due now, and it counts as a move back.
        assert_eq!(
            pins.correction_due(MAIN, (369, 315), &vm(), now),
            Some((450, 315))
        );
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        assert_eq!(pins.correction_due(MAIN, (369, 315), &vm(), now), None);
        // A target whose title can no longer be grabbed is not restored.
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        let layout = Layout {
            title_reachable: &unreachable,
            ..vm()
        };
        assert_eq!(pins.correction_due(MAIN, (369, 315), &layout, now), None);
        // Unpinned: nothing.
        assert_eq!(
            pins.correction_due("toolset-core-rings", (0, 0), &vm(), now),
            None
        );
    }

    #[test]
    fn a_palette_closed_before_the_move_back_reopens_at_its_pin() {
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        assert_eq!(
            pins.moved(MAIN, (369, 315), &vm(), now),
            MovedDecision::Reassert((450, 315))
        );
        // Closed at the clamp: the pin is saved and the pin ends.
        let kept = pins.position_to_keep(MAIN, Some((369, 315)), Some(&vm()), now);
        assert_eq!(kept, Some((450, 315)));
        pins.close(MAIN, kept);
        assert_eq!(pins.target(MAIN, now), None);
        // The hidden window is still at the clamp: reopen from the saved position, once.
        assert_eq!(
            pins.take_closed_pin(MAIN, Some((369, 315)), &vm())
                .map(|pin| pin.position),
            Some((450, 315))
        );
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &vm())
            .is_none());

        // Moved elsewhere while hidden: its live frame, not the old record.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.close(MAIN, Some((450, 315)));
        assert!(pins
            .take_closed_pin(MAIN, Some((100, 100)), &vm())
            .is_none());
        // Closed with no pin: the caller passes nothing, and nothing is recorded.
        pins.close(MAIN, None);
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &vm())
            .is_none());
        // A destroyed window, or a new pin, drops the record.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.close(MAIN, Some((450, 315)));
        pins.forget(MAIN);
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &vm())
            .is_none());
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.close(MAIN, Some((450, 315)));
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &vm())
            .is_none());
    }

    #[test]
    fn a_palette_resized_in_place_and_closed_reopens_at_its_pin() {
        // Main's 1311-px frame pinned at 450 is clamped to 1680 - 1311 = 369 as it maps; a content
        // fit then shrinks it in place to 1200 px, which would fit at 450 (450 + 1200 = 1650).
        // Closed before the move back landed, the hidden window still sits at 369.
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1200, 80), now);
        let fitted = Layout {
            size: (1200, 80),
            ..vm()
        };
        assert_eq!(predicted_clamp((450, 315), (1200, 80), &SCREEN), None);
        let kept = pins.position_to_keep(MAIN, Some((369, 315)), Some(&fitted), now);
        assert_eq!(kept, Some((450, 315)));
        pins.close(MAIN, kept);
        // Reopened with the 1200-px frame: 369 is the clamp of the 1311-px frame the target had,
        // so the saved position wins, once.
        let closed = pins
            .take_closed_pin(MAIN, Some((369, 315)), &fitted)
            .unwrap();
        pins.pin(MAIN, closed, Some(fitted.size), now);
        assert_eq!(
            pins.correction_due(MAIN, (369, 315), &fitted, now),
            Some((450, 315))
        );
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &fitted)
            .is_none());

        // Anywhere else is still a move made while hidden.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1200, 80), now);
        pins.close(MAIN, Some((450, 315)));
        assert!(pins
            .take_closed_pin(MAIN, Some((400, 315)), &fitted)
            .is_none());

        // A record with no frame history (the saved position was not the pin's target) is judged
        // with the live frame alone.
        pins.pin(MAIN, (450, 315), Some(MAIN_SIZE), now);
        pins.resized_by_chemdraft(MAIN, (1200, 80), now);
        pins.close(MAIN, Some((300, 315)));
        assert!(pins
            .take_closed_pin(MAIN, Some((369, 315)), &fitted)
            .is_none());
    }

    /// A work area as `monitor_query::work_area` gives it, from (x, y, width, height).
    fn area_of((x, y, width, height): (i64, i64, i64, i64)) -> WorkArea {
        let int = |value: i64| i32::try_from(value).unwrap();
        WorkArea {
            x: int(x),
            y: int(y),
            width: int(width),
            height: int(height),
        }
    }

    /// The Linux VM under KWin/XWayland at 150%: a 1680 x 1050 screen whose `_NET_WORKAREA`
    /// (0,0,1120,654) and `_NET_DESKTOP_GEOMETRY` (1120 x 700) are in logical pixels.
    fn vm_150() -> [WorkArea; 1] {
        [area_of(crate::monitor_query::primary_x11_work_area(
            (0, 0, 1680, 1050),
            (1680, 1050),
            (1120, 700),
            (0, 0, 1120, 654),
        ))]
    }

    /// What Tauri reported for it: `_NET_WORKAREA` as it is.
    const VM_150_LOGICAL: [WorkArea; 1] = [WorkArea {
        x: 0,
        y: 0,
        width: 1120,
        height: 654,
    }];

    /// Main's outer frame on the VM at 150%.
    const MAIN_150: (i32, i32) = (1306, 60);

    #[test]
    fn the_150_percent_vm_predicts_kwins_push_of_main_end_to_end() {
        let areas = vm_150();
        assert_eq!(
            areas[0],
            WorkArea {
                x: 0,
                y: 0,
                width: 1680,
                height: 981
            }
        );
        assert_eq!(
            predicted_clamp((495, 300), MAIN_150, &areas),
            Some((374, 300))
        );
        assert_eq!(
            predicted_clamp((496, 300), MAIN_150, &areas),
            Some((374, 300))
        );
        assert_eq!(
            predicted_clamp((495, 300), (1334, 60), &areas),
            Some((346, 300))
        );
        // Tauri's logical area predicted x = 0, so KWin's push to 374 passed for a user's move.
        assert_eq!(
            predicted_clamp((495, 300), MAIN_150, &VM_150_LOGICAL),
            Some((0, 300))
        );
        let layout = |work_areas| Layout {
            size: MAIN_150,
            work_areas,
            title_reachable: &reachable,
        };
        let now = Instant::now();
        let mut pins = MapPins::default();
        pins.pin(MAIN, (495, 300), Some(MAIN_150), now);
        assert_eq!(
            pins.moved(MAIN, (374, 300), &layout(&areas), now),
            MovedDecision::Reassert((495, 300))
        );
        let mut before = MapPins::default();
        before.pin(MAIN, (495, 300), Some(MAIN_150), now);
        assert_eq!(
            before.moved(MAIN, (374, 300), &layout(&VM_150_LOGICAL), now),
            MovedDecision::Moved
        );
        // Step 7: the toolbar resized while held, pushed for its new width.
        let mut resized = MapPins::default();
        resized.pin(MAIN, (495, 300), Some(MAIN_150), now);
        resized.resized_by_chemdraft(MAIN, (1334, 60), now);
        let wider = Layout {
            size: (1334, 60),
            ..layout(&areas)
        };
        assert_eq!(
            resized.moved(MAIN, (346, 300), &wider, now),
            MovedDecision::Reassert((495, 300))
        );
    }

    #[test]
    fn art_pushed_for_its_creation_frame_at_150_percent_is_kwins_clamp_live_and_after_expiry() {
        // Art fully on screen at 1105 with its fitted 558-px frame (right edge 1663 of 1680),
        // mapped with the 638-px frame it was built with: KWin pushed it to 1680 - 638 = 1042.
        const ART: &str = "toolset-core-art";
        let areas = vm_150();
        let created = crate::creation_pin_frame((638.0, 58.0), 1.0);
        assert_eq!(created, (638, 58));
        let fitted = Layout {
            size: (558, 58),
            work_areas: &areas,
            title_reachable: &reachable,
        };
        assert_eq!(predicted_clamp((1105, 200), (558, 58), &areas), None);
        assert_eq!(
            predicted_clamp((1105, 200), created, &areas),
            Some((1042, 200))
        );
        let now = Instant::now();
        let pinned = |pins: &mut MapPins| {
            pins.pin(ART, (1105, 200), Some(created), now);
            pins.resized_by_chemdraft(ART, (558, 58), now);
        };
        let mut live = MapPins::default();
        pinned(&mut live);
        assert_eq!(
            live.moved(ART, (1042, 200), &fitted, now),
            MovedDecision::Reassert((1105, 200))
        );
        let mut late = MapPins::default();
        pinned(&mut late);
        let after = now + PIN_DURATION + Duration::from_millis(2200);
        assert_eq!(
            late.moved(ART, (1042, 200), &fitted, after),
            MovedDecision::LateClamp((1105, 200))
        );
        assert_eq!(
            late.position_to_keep(ART, Some((1042, 200)), Some(&fitted), after),
            Some((1105, 200))
        );
        // With Tauri's logical area the 638-px frame's clamp was 1120 - 638 = 482: 1042 was saved.
        let mut before = MapPins::default();
        pinned(&mut before);
        let logical = Layout {
            work_areas: &VM_150_LOGICAL,
            ..fitted
        };
        assert_eq!(
            before.moved(ART, (1042, 200), &logical, now),
            MovedDecision::Moved
        );
    }

    /// KWin's map clamp under XWayland at `scale`, on one axis: the frame of `length` physical
    /// pixels at `start` is pushed inside the logical area `[area.0, area.1)` in logical pixels
    /// (doubles), its logical position snapped with `snap`, then converted back to X pixels with
    /// `to_x`.
    fn kwin_axis(
        start: i32,
        length: i32,
        area: (i64, i64),
        scale: f64,
        snap: fn(f64) -> f64,
        to_x: fn(f64) -> f64,
    ) -> i32 {
        let (area_start, area_end) = (area.0 as f64, area.1 as f64);
        let length = f64::from(length) / scale;
        let mut position = f64::from(start) / scale;
        if position + length > area_end {
            position = area_end - length;
        }
        if position < area_start {
            position = area_start;
        }
        to_x(snap(position) * scale) as i32
    }

    #[test]
    fn the_rounding_slack_covers_kwins_logical_clamp_at_125_150_and_175_percent() {
        // (how KWin snaps a logical position, how it converts the result back to X pixels)
        type Model = (fn(f64) -> f64, fn(f64) -> f64);
        let exact: fn(f64) -> f64 = |value| value;
        let models: [Model; 4] = [
            (exact, f64::round),
            (exact, f64::floor),
            (f64::round, f64::round),
            (f64::round, f64::floor),
        ];
        let mut worst = 0;
        // (scale, physical screen, KWin's logical screen: the physical one over the scale,
        // rounded)
        for (scale, screen, logical) in [
            (1.25, (1680, 1050), (1344, 840)),
            (1.5, (1680, 1050), (1120, 700)),
            (1.75, (1680, 1050), (960, 600)),
            (1.25, (1920, 1080), (1536, 864)),
            (1.5, (1920, 1080), (1280, 720)),
            (1.75, (1920, 1080), (1097, 617)),
        ] {
            for (left_panel, bottom_panel) in [(0, 0), (0, 44), (25, 0), (37, 45)] {
                let net = (
                    left_panel,
                    0,
                    logical.0 - left_panel,
                    logical.1 - bottom_panel,
                );
                let areas = [area_of(crate::monitor_query::primary_x11_work_area(
                    (0, 0, screen.0, screen.1),
                    screen,
                    logical,
                    net,
                ))];
                let area = areas[0];
                for width in (300..=1400).step_by(37) {
                    let height = 58 + width % 31;
                    for overhang in [1, 2, 3, 7, 50, 333] {
                        let cases = [
                            // Past the right edge and the bottom.
                            (
                                area.x + area.width - width + overhang,
                                area.y + area.height - height + overhang,
                            ),
                            // Past the left edge, inside vertically.
                            (area.x - overhang, area.y + 10),
                        ];
                        for target in cases {
                            let Some(predicted) = predicted_clamp(target, (width, height), &areas)
                            else {
                                continue;
                            };
                            for (snap, to_x) in models {
                                let kwin = (
                                    kwin_axis(
                                        target.0,
                                        width,
                                        (left_panel, logical.0),
                                        scale,
                                        snap,
                                        to_x,
                                    ),
                                    kwin_axis(
                                        target.1,
                                        height,
                                        (0, logical.1 - bottom_panel),
                                        scale,
                                        snap,
                                        to_x,
                                    ),
                                );
                                let off = (kwin.0 - predicted.0)
                                    .abs()
                                    .max((kwin.1 - predicted.1).abs());
                                worst = worst.max(off);
                                assert!(
                                    off <= TOLERANCE,
                                    "{scale} {screen:?} {net:?} {target:?} {width}: KWin {kwin:?}, \
                                     predicted {predicted:?}"
                                );
                                // A push the slack cannot tell from the target is no push.
                                if !near(kwin, target) {
                                    assert!(
                                        is_clamp_of(target, (width, height), kwin, &areas),
                                        "{scale} {net:?} {target:?} {width}: {kwin:?}"
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
        // KWin lands on the predicted pixel or one beside it.
        assert_eq!(worst, 1);
    }

    /// Main's real frame on the VM at 150% (GTK scale 1, the content drawn at 1.5x): wider than
    /// the 1680-px work area.
    const WIDE_MAIN_150: (i32, i32) = (1959, 90);

    /// The restore's reachable test (lib.rs `PalettePinFrame`) for that frame on the VM at 150%,
    /// with the wide-palette setting `reach`.
    fn wide_main_reachable(reach: crate::WidePaletteReach) -> impl Fn((i32, i32)) -> bool {
        move |position| {
            vm_150().iter().any(|area| {
                crate::toolset_reachable_in_physical_work_area(
                    position,
                    f64::from(WIDE_MAIN_150.0),
                    1.0,
                    &tauri::PhysicalRect {
                        position: tauri::PhysicalPosition::new(area.x, area.y),
                        size: tauri::PhysicalSize::new(
                            u32::try_from(area.width).unwrap(),
                            u32::try_from(area.height).unwrap(),
                        ),
                    },
                    reach,
                )
            })
        }
    }

    #[test]
    fn kwins_push_of_a_toolbar_wider_than_the_screen_lands_at_its_left_edge() {
        let areas = vm_150();
        // keepInArea moves the right edge in first (1680 - 1959 = -279), then the left edge, which
        // wins: every push of a frame wider than the area lands at x = 0, y unchanged.
        for x in [-1703, -279, -200, -14, -13, 300, 1660] {
            assert_eq!(
                predicted_clamp((x, 300), WIDE_MAIN_150, &areas),
                Some((0, 300)),
                "x {x}"
            );
        }
        // Already at the left edge: the left edge is inside, the right overhang cannot be fixed.
        assert_eq!(predicted_clamp((0, 300), WIDE_MAIN_150, &areas), None);
        // KWin's own clamp in its logical pixels (1120 x 654 at 150%) agrees.
        let exact: fn(f64) -> f64 = |value| value;
        for x in [-1703, -279, -200, -14, -13, 300, 1660] {
            for (snap, to_x) in [
                (exact, f64::round as fn(f64) -> f64),
                (f64::round, f64::floor),
            ] {
                assert_eq!(
                    kwin_axis(x, WIDE_MAIN_150.0, (0, 1120), 1.5, snap, to_x),
                    0,
                    "x {x}"
                );
            }
        }
    }

    #[test]
    fn a_wide_toolbar_dropped_off_the_left_edge_is_moved_back_after_kwins_push() {
        let areas = vm_150();
        let now = Instant::now();
        for reach in [
            crate::WidePaletteReach::RailOnly,
            crate::WidePaletteReach::VisibleWidth,
        ] {
            let rule = wide_main_reachable(reach);
            let layout = Layout {
                size: WIDE_MAIN_150,
                work_areas: &areas,
                title_reachable: &rule,
            };
            let on = reach == crate::WidePaletteReach::VisibleWidth;
            // Dropped with its right end flush (x = -279), then a dialog or a reopen maps it again
            // and KWin pushes it to 0.
            let mut pins = MapPins::default();
            pins.pin(MAIN, (-279, 300), Some(WIDE_MAIN_150), now);
            assert_eq!(
                pins.moved(MAIN, (0, 300), &layout, now),
                if on {
                    MovedDecision::Reassert((-279, 300))
                } else {
                    // Today: its grip rail is off screen, so the pin is dropped and 0 is saved.
                    MovedDecision::Unreachable((-279, 300))
                }
            );
            if on {
                assert_eq!(
                    pins.moved(MAIN, (-279, 300), &layout, now),
                    MovedDecision::AtPin
                );
            }
            // Hidden again while it still sits at the push: the dropped spot is what is kept.
            let mut hidden = MapPins::default();
            hidden.pin(MAIN, (-279, 300), Some(WIDE_MAIN_150), now);
            hidden.mark_dialog_restore(MAIN, now);
            assert_eq!(
                hidden.position_to_keep(MAIN, Some((0, 300)), Some(&layout), now),
                Some(if on { (-279, 300) } else { (0, 300) })
            );
            // A real move by the user (another row, or anywhere but the push) ends the pin and is
            // saved, with the setting on or off.
            let mut user = MapPins::default();
            user.pin(MAIN, (-279, 300), Some(WIDE_MAIN_150), now);
            assert_eq!(
                user.moved(MAIN, (0, 420), &layout, now),
                MovedDecision::Moved
            );
            user.pin(MAIN, (-279, 300), Some(WIDE_MAIN_150), now);
            assert_eq!(
                user.moved(MAIN, (-600, 300), &layout, now),
                MovedDecision::Moved
            );
            // Its rail on screen (overhanging only the right edge): moved back either way.
            let mut right = MapPins::default();
            right.pin(MAIN, (300, 300), Some(WIDE_MAIN_150), now);
            assert_eq!(
                right.moved(MAIN, (0, 300), &layout, now),
                MovedDecision::Reassert((300, 300))
            );
            // Truly lost (less than the minimum on screen): dropped, so the usual recovery keeps it
            // reachable, with the setting on or off.
            let lost = 256 - 1 - WIDE_MAIN_150.0;
            let mut far = MapPins::default();
            far.pin(MAIN, (lost, 300), Some(WIDE_MAIN_150), now);
            assert_eq!(
                far.moved(MAIN, (0, 300), &layout, now),
                MovedDecision::Unreachable((lost, 300))
            );
        }
    }
}
