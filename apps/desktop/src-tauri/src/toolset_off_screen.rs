//! Palettes left completely off every work area (ledger toolbar-offscreen-first-launch, Windows:
//! the Main toolbar came up at physical (-856, 398), off every work area, and that frame was saved
//! over the good stored one). Owner rule (12-13): a fully off-screen position is never written over
//! a stored one, and the palette is brought back; a partly off-screen palette is saved exactly as
//! before.
//!
//! Judging a frame is cheap for an ordinary drag: the work areas read last are kept for
//! [`WORK_AREA_CACHE_TTL`], and a frame on one of them needs no monitor query. The recovery runs on
//! the main thread, so every monitor and work-area read it makes is made there (tao reads NSScreen
//! on macOS assuming the main thread; GTK and Xlib belong to it on Linux), and at most one runs per
//! palette ([`OffScreenRecoveries`]): Windows' modal move loop sends a Moved event for every step of
//! a drag.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use tauri::{Manager, Runtime};

use super::{monitor_query, panel_window_frame, utility_window, ContentFitPlatform, ScreenRect};

/// The rectangle a palette's outer frame at physical `position`, `outer` px, covers in the units
/// its platform's work areas are judged in ([`judged_work_areas`]): points on macOS (AppKit reports
/// the frame at the window's backing `scale`), virtual-desktop pixels elsewhere. On Windows the
/// outer frame includes the invisible resize border, so only a frame off-screen even by its outer
/// edges counts. `None` when it cannot be judged (macOS with no usable scale).
pub(crate) fn judged_frame(
    platform: ContentFitPlatform,
    position: (i32, i32),
    outer: (u32, u32),
    scale: Option<f64>,
) -> Option<ScreenRect> {
    let (x, y) = (f64::from(position.0), f64::from(position.1));
    let (width, height) = (f64::from(outer.0), f64::from(outer.1));
    match platform {
        ContentFitPlatform::MacOs => {
            let scale = scale.filter(|scale| scale.is_finite() && *scale > 0.0)?;
            Some(ScreenRect::new(
                x / scale,
                y / scale,
                width / scale,
                height / scale,
            ))
        }
        ContentFitPlatform::Windows | ContentFitPlatform::Linux => {
            Some(ScreenRect::new(x, y, width, height))
        }
    }
}

/// Each monitor's work area in the units [`judged_frame`] uses: `logical` (points) on macOS,
/// `physical` (virtual-desktop pixels) elsewhere. Generic over the monitor so every host tests both.
pub(crate) fn judged_work_areas<M>(
    platform: ContentFitPlatform,
    monitors: &[M],
    logical: impl Fn(&M) -> ScreenRect,
    physical: impl Fn(&M) -> ScreenRect,
) -> Vec<ScreenRect> {
    match platform {
        ContentFitPlatform::MacOs => monitors.iter().map(logical).collect(),
        ContentFitPlatform::Windows | ContentFitPlatform::Linux => {
            monitors.iter().map(physical).collect()
        }
    }
}

/// How long the work areas read last decide that a frame on one of them is on screen, without a
/// monitor query. A monitor unplugged meanwhile can let one position on its old area be saved; the
/// next opening clamps that as it does any saved position.
pub(crate) const WORK_AREA_CACHE_TTL: Duration = Duration::from_secs(2);

/// The work areas read last, in judged units, and when.
#[derive(Debug, Default)]
pub(crate) struct WorkAreaCache {
    areas: Vec<ScreenRect>,
    read_at: Option<Instant>,
}

impl WorkAreaCache {
    /// Whether `frame` is known to be on screen at `now`: the areas are fresh and it overlaps one.
    /// Never says a frame is off screen; that always takes a fresh read.
    pub(crate) fn holds(&self, frame: ScreenRect, now: Instant) -> bool {
        self.read_at
            .is_some_and(|read_at| now.saturating_duration_since(read_at) < WORK_AREA_CACHE_TTL)
            && self.areas.iter().any(|area| frame.overlap_area(area) > 0.0)
    }

    pub(crate) fn store(&mut self, areas: Vec<ScreenRect>, now: Instant) {
        self.areas = areas;
        self.read_at = Some(now);
    }
}

static WORK_AREA_CACHE: LazyLock<Mutex<WorkAreaCache>> =
    LazyLock::new(|| Mutex::new(WorkAreaCache::default()));

fn with_work_area_cache<T>(task: impl FnOnce(&mut WorkAreaCache) -> T) -> T {
    task(
        &mut WORK_AREA_CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    )
}

/// Whether a palette window whose outer frame starts at physical `position` lies completely off
/// every monitor's work area ([`panel_window_frame::frame_lies_off_every_work_area`]), judged with
/// its live outer size. `false` whenever that cannot be judged: native Wayland (the compositor
/// places windows and positions are unknown, as recovery skips them), an unreadable frame, or no
/// monitor information. Called on the main thread (window events, sync commands, the recovery).
pub(crate) fn toolset_frame_lies_off_screen<R: Runtime>(
    window: &tauri::Window<R>,
    position: tauri::PhysicalPosition<i32>,
) -> bool {
    let app = window.app_handle();
    if utility_window::uses_native_wayland(app).unwrap_or(true) {
        return false;
    }
    let Ok(size) = window.outer_size() else {
        return false;
    };
    let platform = ContentFitPlatform::current();
    let Some(frame) = judged_frame(
        platform,
        (position.x, position.y),
        (size.width, size.height),
        window.scale_factor().ok(),
    ) else {
        return false;
    };
    let now = Instant::now();
    if with_work_area_cache(|cache| cache.holds(frame, now)) {
        return false;
    }
    let monitors = monitor_query::available_monitors(app).unwrap_or_default();
    let areas = judged_work_areas(
        platform,
        &monitors,
        super::monitor_logical_work_area,
        |monitor| super::physical_work_area_rect(&monitor_query::work_area(monitor)),
    );
    let off = panel_window_frame::frame_lies_off_every_work_area(frame, &areas);
    with_work_area_cache(|cache| cache.store(areas, now));
    off
}

/// What saving a palette's position did ([`persist_toolset_position_on_screen`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ToolsetPositionSave {
    /// Handed to `persist_toolset_position`.
    Saved,
    /// Refused: the frame lies completely off every work area, so the stored position stays.
    OffScreen,
}

/// Save a palette's position unless its frame at `physical` lies completely off every work area
/// ([`toolset_frame_lies_off_screen`]). Every save of a palette's position (its Moved event, a
/// resize that makes a fitted inspector's frame the user's, a close) goes through here.
pub(crate) fn persist_toolset_position_on_screen<R: Runtime>(
    window: &tauri::Window<R>,
    toolset_id: &str,
    physical: tauri::PhysicalPosition<i32>,
    scale: f64,
) -> Result<ToolsetPositionSave, String> {
    if toolset_frame_lies_off_screen(window, physical) {
        super::palette_frame_log(format_args!(
            "save-position label={} toolset={toolset_id} physical=({}, {}) \
             not-saved=off-every-work-area",
            window.label(),
            physical.x,
            physical.y
        ));
        return Ok(ToolsetPositionSave::OffScreen);
    }
    super::persist_toolset_position(window.app_handle(), toolset_id, physical, scale)
        .map(|()| ToolsetPositionSave::Saved)
}

/// The palettes with an off-screen recovery in flight, each with whether another off-screen Moved
/// event arrived while it was pending (`dirty`).
#[derive(Debug, Default)]
pub(crate) struct OffScreenRecoveries {
    pending: HashMap<String, bool>,
}

impl OffScreenRecoveries {
    /// Ask to recover `label`: `true` when none is in flight, now recorded (the caller schedules
    /// it); `false` when one is, which is marked to judge the palette once more when it ends.
    fn request(&mut self, label: &str) -> bool {
        match self.pending.get_mut(label) {
            Some(dirty) => {
                *dirty = true;
                false
            }
            None => {
                self.pending.insert(label.to_string(), false);
                true
            }
        }
    }

    /// The recovery starts: it judges the live frame, so earlier events are covered.
    fn begin(&mut self, label: &str) {
        if let Some(dirty) = self.pending.get_mut(label) {
            *dirty = false;
        }
    }

    fn take_dirty(&mut self, label: &str) -> bool {
        self.pending.get_mut(label).is_some_and(std::mem::take)
    }

    fn finish(&mut self, label: &str) {
        self.pending.remove(label);
    }

    #[cfg(test)]
    fn is_pending(&self, label: &str) -> bool {
        self.pending.contains_key(label)
    }
}

/// One palette's recovery in flight. Dropping it, after the recovery ran, or unrun when it could
/// not be scheduled, or during a panic's unwinding, lets the next off-screen event start another.
pub(crate) struct PendingRecovery {
    registry: &'static Mutex<OffScreenRecoveries>,
    label: String,
}

impl PendingRecovery {
    /// Record a recovery of `label` in `registry`, or `None` when one is already in flight.
    pub(crate) fn request(
        registry: &'static Mutex<OffScreenRecoveries>,
        label: &str,
    ) -> Option<Self> {
        lock(registry).request(label).then(|| Self {
            registry,
            label: label.to_string(),
        })
    }
}

impl Drop for PendingRecovery {
    fn drop(&mut self) {
        lock(self.registry).finish(&self.label);
    }
}

fn lock(registry: &Mutex<OffScreenRecoveries>) -> std::sync::MutexGuard<'_, OffScreenRecoveries> {
    registry
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Run a pending recovery: `recover` when `still_off_screen` (judged now, at the frame the palette
/// has come to rest at), then once more if an off-screen event arrived meanwhile and the frame it
/// left is still off screen. The registry is never locked while either runs, so an event either
/// raises re-enters it safely. Returns how many recoveries ran.
pub(crate) fn run_pending(
    pending: PendingRecovery,
    mut still_off_screen: impl FnMut() -> bool,
    mut recover: impl FnMut(),
) -> usize {
    lock(pending.registry).begin(&pending.label);
    let mut recovered = 0;
    if still_off_screen() {
        recover();
        recovered += 1;
    }
    let dirty = lock(pending.registry).take_dirty(&pending.label);
    if dirty && still_off_screen() {
        recover();
        recovered += 1;
    }
    recovered
}

static OFF_SCREEN_RECOVERIES: LazyLock<Mutex<OffScreenRecoveries>> =
    LazyLock::new(|| Mutex::new(OffScreenRecoveries::default()));

/// Bring back a palette whose Moved event found it completely off every work area (the save was
/// refused, [`persist_toolset_position_on_screen`]): the usual recovery moves it onto the work area
/// its origin belongs to, or the primary one, and records the move as a fit, which is never saved
/// (B9). At most one is in flight per palette; another off-screen event meanwhile only marks it to
/// judge the final frame once more.
///
/// It runs on the main thread, after this event: a task posted from the main thread runs in place
/// (Tauri's `run_on_main_thread`), and the move it makes would re-enter this window's handler while
/// it runs, so a runtime task posts it, without waiting. No thread is started and nothing blocks.
pub(crate) fn recover_toolset_off_screen<R: Runtime>(window: &tauri::Window<R>, toolset_id: &str) {
    let Some(pending) = PendingRecovery::request(&OFF_SCREEN_RECOVERIES, window.label()) else {
        return;
    };
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let resizable = super::toolset_is_resizable(toolset_id);
    let main_app = app.clone();
    let task = move || {
        run_pending(
            pending,
            || frame_still_lies_off_screen(&main_app, &label),
            || {
                if let Some(palette) = main_app.get_webview_window(&label) {
                    super::recover_offscreen_toolset_window(
                        &main_app,
                        &palette,
                        resizable,
                        "off-screen move",
                    );
                }
            },
        );
    };
    tauri::async_runtime::spawn(async move {
        // Unscheduled, the task is dropped with its pending entry.
        if let Err(error) = app.run_on_main_thread(task) {
            eprintln!("Could not schedule the ChemDraft off-screen toolbar recovery: {error}");
        }
    });
}

/// Whether the palette `label` still exists, is shown (visible, not minimized), utilities are not
/// suspended for a dialog, and its live frame lies off every work area. Anything else: nothing to
/// recover, and no fit is recorded (a stale fit would swallow a later user move).
fn frame_still_lies_off_screen<R: Runtime>(app: &tauri::AppHandle<R>, label: &str) -> bool {
    if super::utility_windows_suspended() {
        return false;
    }
    let Some(palette) = app.get_webview_window(label) else {
        return false;
    };
    let webview: &tauri::Webview<R> = palette.as_ref();
    let window = webview.window();
    super::visible_toolset_physical_position(&window)
        .is_some_and(|position| toolset_frame_lies_off_screen(&window, position))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> ScreenRect {
        ScreenRect::new(x, y, width, height)
    }

    fn registry() -> &'static Mutex<OffScreenRecoveries> {
        Box::leak(Box::new(Mutex::new(OffScreenRecoveries::default())))
    }

    const MAIN: &str = "toolset-core-main";

    #[test]
    fn macos_judges_an_off_screen_frame_in_points_and_other_platforms_in_pixels() {
        // Main at physical (-1712, 796), 1600 x 124, on a 2x Retina display: (-856, 398) pt.
        let position = (-1712, 796);
        let outer = (1600, 124);
        assert_eq!(
            judged_frame(ContentFitPlatform::MacOs, position, outer, Some(2.0)),
            Some(rect(-856.0, 398.0, 800.0, 62.0))
        );
        for platform in [ContentFitPlatform::Windows, ContentFitPlatform::Linux] {
            assert_eq!(
                judged_frame(platform, position, outer, Some(2.0)),
                Some(rect(-1712.0, 796.0, 1600.0, 124.0)),
                "{platform:?}"
            );
            // Their judgement needs no scale.
            assert!(judged_frame(platform, position, outer, None).is_some());
        }
        // macOS cannot judge without a usable scale.
        for scale in [None, Some(0.0), Some(f64::NAN)] {
            assert_eq!(
                judged_frame(ContentFitPlatform::MacOs, position, outer, scale),
                None
            );
        }
        // Each monitor's work area in the same units: (logical, physical) pairs.
        let monitors = [(
            rect(0.0, 24.0, 1440.0, 876.0),
            rect(0.0, 48.0, 2880.0, 1752.0),
        )];
        let areas = |platform| judged_work_areas(platform, &monitors, |m| m.0, |m| m.1);
        assert_eq!(areas(ContentFitPlatform::MacOs), vec![monitors[0].0]);
        assert_eq!(areas(ContentFitPlatform::Windows), vec![monitors[0].1]);
        assert_eq!(areas(ContentFitPlatform::Linux), vec![monitors[0].1]);
        // The same frame is off screen in each platform's own units.
        for platform in [
            ContentFitPlatform::MacOs,
            ContentFitPlatform::Windows,
            ContentFitPlatform::Linux,
        ] {
            let frame = judged_frame(platform, position, outer, Some(2.0)).unwrap();
            assert!(
                panel_window_frame::frame_lies_off_every_work_area(frame, &areas(platform)),
                "{platform:?}"
            );
            // Dragged back to x = 200 px it is on screen.
            let frame = judged_frame(platform, (200, 796), outer, Some(2.0)).unwrap();
            assert!(
                !panel_window_frame::frame_lies_off_every_work_area(frame, &areas(platform)),
                "{platform:?}"
            );
        }
    }

    #[test]
    fn an_ordinary_drag_on_a_known_work_area_needs_no_monitor_query() {
        let start = Instant::now();
        let mut cache = WorkAreaCache::default();
        let on_screen = rect(400.0, 300.0, 800.0, 62.0);
        // Nothing read yet: the first event queries.
        assert!(!cache.holds(on_screen, start));
        cache.store(vec![rect(0.0, 0.0, 1920.0, 1032.0)], start);
        // Every event of the drag within the cache's life is judged without one.
        assert!(cache.holds(on_screen, start + Duration::from_millis(500)));
        assert!(cache.holds(
            rect(1800.0, 300.0, 800.0, 62.0),
            start + Duration::from_millis(1500)
        ));
        // Off every cached area, or once the cache is stale, it queries again.
        assert!(!cache.holds(rect(-856.0, 398.0, 800.0, 62.0), start));
        assert!(!cache.holds(on_screen, start + WORK_AREA_CACHE_TTL));
    }

    #[test]
    fn a_second_off_screen_event_while_a_recovery_is_pending_starts_no_other() {
        let registry = registry();
        let first = PendingRecovery::request(registry, MAIN).expect("first recovery");
        // Hundreds of Moved events from Windows' modal move loop: none starts another.
        for _ in 0..200 {
            assert!(PendingRecovery::request(registry, MAIN).is_none());
        }
        // Another palette has its own.
        let other = PendingRecovery::request(registry, "toolset-core-other");
        assert!(other.is_some());
        drop(first);
        assert!(!lock(registry).is_pending(MAIN));
        // Once it is done, a new off-screen event starts one again.
        assert!(PendingRecovery::request(registry, MAIN).is_some());
    }

    #[test]
    fn the_final_resting_position_is_judged_once_after_the_pending_recovery() {
        let registry = registry();
        // Events that arrived before it ran are covered by judging the live frame.
        let pending = PendingRecovery::request(registry, MAIN).unwrap();
        assert!(PendingRecovery::request(registry, MAIN).is_none());
        let mut judged = 0;
        let recovered = run_pending(
            pending,
            || {
                judged += 1;
                true
            },
            || {},
        );
        assert_eq!((judged, recovered), (1, 1));
        assert!(!lock(registry).is_pending(MAIN));

        // An off-screen event while it runs (the user dropped it off again) is judged once more,
        // at the frame it came to rest at, and recovered.
        let pending = PendingRecovery::request(registry, MAIN).unwrap();
        let mut judged = 0;
        let mut recovered_calls = 0;
        let recovered = run_pending(
            pending,
            || {
                judged += 1;
                true
            },
            || {
                recovered_calls += 1;
                if recovered_calls == 1 {
                    assert!(PendingRecovery::request(registry, MAIN).is_none());
                    assert!(PendingRecovery::request(registry, MAIN).is_none());
                }
            },
        );
        assert_eq!((judged, recovered, recovered_calls), (2, 2, 2));

        // Back on screen by then: judged once more, nothing moved.
        let pending = PendingRecovery::request(registry, MAIN).unwrap();
        let mut judgements = [true, false].into_iter();
        let mut moves = 0;
        let recovered = run_pending(
            pending,
            || judgements.next().unwrap(),
            || {
                moves += 1;
                if moves == 1 {
                    assert!(PendingRecovery::request(registry, MAIN).is_none());
                }
            },
        );
        assert_eq!((recovered, moves), (1, 1));
        assert!(judgements.next().is_none());
        assert!(!lock(registry).is_pending(MAIN));
    }

    #[test]
    fn a_recovery_that_finds_the_palette_gone_hidden_or_back_on_screen_does_nothing() {
        let registry = registry();
        let pending = PendingRecovery::request(registry, MAIN).unwrap();
        let mut moved = false;
        assert_eq!(run_pending(pending, || false, || moved = true), 0);
        assert!(!moved);
        assert!(!lock(registry).is_pending(MAIN));
    }

    #[test]
    fn a_recovery_that_panics_or_is_never_scheduled_frees_its_palette() {
        let registry = registry();
        let pending = PendingRecovery::request(registry, MAIN).unwrap();
        let unwound = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            run_pending(pending, || true, || panic!("recovery failed"));
        }));
        assert!(unwound.is_err());
        assert!(!lock(registry).is_pending(MAIN));
        // A task the event loop never runs is dropped with its entry.
        let task = {
            let pending = PendingRecovery::request(registry, MAIN).unwrap();
            move || drop(pending)
        };
        assert!(lock(registry).is_pending(MAIN));
        drop(task);
        assert!(!lock(registry).is_pending(MAIN));
    }
}
