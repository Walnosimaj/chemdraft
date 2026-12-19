//! Panel positions are logical offsets from an identified monitor's physical origin.

use super::{logical_toolset_position_from_physical, ScreenRect, ToolsetWindowPosition};

pub(super) const MIN_WIDTH: f64 = 280.0;
pub(super) const MIN_HEIGHT: f64 = 200.0;
const TITLE_HEIGHT: f64 = 28.0;

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct MonitorIdentity {
    pub name: Option<String>,
    pub position: (i32, i32),
    pub size: (u32, u32),
}

#[derive(Clone, Debug)]
pub(super) struct Monitor {
    pub identity: MonitorIdentity,
    pub scale: f64,
    pub work_area: ScreenRect,
}

impl Monitor {
    pub fn from_native(monitor: &tauri::Monitor) -> Self {
        let origin = monitor.position();
        let size = monitor.size();
        let area = crate::monitor_query::work_area(monitor);
        let scale = monitor.scale_factor();
        Self {
            identity: MonitorIdentity {
                name: monitor.name().cloned(),
                position: (origin.x, origin.y),
                size: (size.width, size.height),
            },
            scale,
            work_area: ScreenRect::new(
                (f64::from(area.position.x) - f64::from(origin.x)) / scale,
                (f64::from(area.position.y) - f64::from(origin.y)) / scale,
                f64::from(area.size.width) / scale,
                f64::from(area.size.height) / scale,
            ),
        }
    }

    fn valid(&self) -> bool {
        self.scale.is_finite()
            && self.scale > 0.0
            && [
                self.work_area.x,
                self.work_area.y,
                self.work_area.width,
                self.work_area.height,
            ]
            .iter()
            .all(|n| n.is_finite())
            && self.work_area.width >= MIN_WIDTH
            && self.work_area.height >= MIN_HEIGHT
            && self.identity.size.0 > 0
            && self.identity.size.1 > 0
    }
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Frame {
    pub monitor: MonitorIdentity,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Placement {
    pub position: (i32, i32),
    pub size: (u32, u32),
    pub scale: f64,
}

impl Placement {
    // Moving can synchronously change DPI. Convert the final size with the destination monitor,
    // then apply both operations on the UI thread without consulting a stale window scale.
    #[cfg(any(not(target_os = "macos"), test))]
    pub fn apply<E>(
        self,
        move_to: impl FnOnce((i32, i32)) -> Result<(), E>,
        resize: impl FnOnce((u32, u32)) -> Result<(), E>,
    ) -> Result<(), E> {
        move_to(self.position)?;
        resize(self.size)
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn appkit_frame(self, primary_height: f64, border: (f64, f64)) -> ScreenRect {
        // Tao's macOS physical monitor origins are global logical origins multiplied by that
        // monitor's scale. Undo that scale, never the window's current (possibly other) scale.
        let width = f64::from(self.size.0) / self.scale + border.0;
        let height = f64::from(self.size.1) / self.scale + border.1;
        ScreenRect::new(
            f64::from(self.position.0) / self.scale,
            primary_height - f64::from(self.position.1) / self.scale - height,
            width,
            height,
        )
    }
}

pub(super) fn default_size(width: Option<f64>, height: Option<f64>) -> (f64, f64) {
    let dimension = |value: Option<f64>, fallback: f64, minimum: f64| {
        value
            .filter(|n| n.is_finite() && *n > 0.0)
            .unwrap_or(fallback)
            .max(minimum)
    };
    (
        dimension(width, 380.0, MIN_WIDTH),
        dimension(height, 520.0, MIN_HEIGHT),
    )
}

impl Frame {
    pub fn first_placement(
        owner_position: (i32, i32),
        owner_size: (u32, u32),
        size: (f64, f64),
        monitor: &Monitor,
    ) -> Option<Placement> {
        let owner = Self::from_physical(owner_position, owner_size, monitor)?;
        let area = monitor.work_area;
        let width = size.0.min(area.width);
        let height = size.1.min(area.height);
        let (x, y) = super::dialog_windows::centered_window_origin(
            ScreenRect::new(owner.x, owner.y, owner.width, owner.height),
            (width, height),
        );
        let panel = Self {
            x,
            y,
            width,
            height,
            ..owner
        };
        Some(if panel.title_strip_reachable(area) {
            panel.placement(monitor)
        } else {
            panel.clamped(area).placement(monitor)
        })
    }

    pub fn from_physical(
        position: (i32, i32),
        size: (u32, u32),
        monitor: &Monitor,
    ) -> Option<Self> {
        if !monitor.valid() {
            return None;
        }
        let frame = Self {
            monitor: monitor.identity.clone(),
            x: (f64::from(position.0) - f64::from(monitor.identity.position.0)) / monitor.scale,
            y: (f64::from(position.1) - f64::from(monitor.identity.position.1)) / monitor.scale,
            width: f64::from(size.0) / monitor.scale,
            height: f64::from(size.1) / monitor.scale,
        };
        frame.valid().then_some(frame)
    }

    fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|n| n.is_finite())
            && self.width > 0.0
            && self.height > 0.0
    }

    fn clamped(&self, area: ScreenRect) -> Self {
        let frame = ScreenRect::new(self.x, self.y, self.width, self.height);
        match fit_frame_in_work_area(frame, area, (MIN_WIDTH, MIN_HEIGHT)) {
            Some(fitted) => Self {
                x: fitted.x,
                y: fitted.y,
                width: fitted.width,
                height: fitted.height,
                ..self.clone()
            },
            None => self.clone(),
        }
    }

    pub fn restore(&self, monitors: &[Monitor]) -> Option<Placement> {
        let monitor = self.attached_monitor(monitors)?;
        Some(self.restored_placement(monitor))
    }

    pub fn hidden_reopen(
        live: Option<&Self>,
        monitors: &[Monitor],
        fallback: impl FnOnce() -> Option<Placement>,
    ) -> Option<Placement> {
        let Some((frame, monitor)) = live.and_then(|frame| {
            frame
                .attached_monitor(monitors)
                .map(|monitor| (frame, monitor))
        }) else {
            return fallback();
        };
        let restored = frame.restored_placement(monitor);
        (restored != frame.placement(monitor)).then_some(restored)
    }

    fn restored_placement(&self, monitor: &Monitor) -> Placement {
        let area = monitor.work_area;
        // The title strip is reachable. Preserve the user's origin even if a normal-size
        // panel extends past the right or bottom edge. Clamp if its dimensions need correction.
        if (MIN_WIDTH..=area.width).contains(&self.width)
            && (MIN_HEIGHT..=area.height).contains(&self.height)
        {
            self.placement(monitor)
        } else {
            self.clamped(area).placement(monitor)
        }
    }

    pub fn restore_normal(&self, monitors: &[Monitor]) -> Option<Placement> {
        let monitor = self.attached_monitor(monitors)?;
        Some(self.placement(monitor))
    }

    fn attached_monitor<'a>(&self, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
        if !self.valid() {
            return None;
        }
        // Name alone is not unique (and can be absent); physical bounds disambiguate it.
        let monitor = monitors
            .iter()
            .find(|m| m.identity == self.monitor && m.valid())?;
        self.title_strip_reachable(monitor.work_area)
            .then_some(monitor)
    }

    fn title_strip_reachable(&self, area: ScreenRect) -> bool {
        // The right edge can contain the Run again button, so keep the label reachable when
        // the left edge is off-screen.
        self.x + self.width / 2.0 >= area.x
            && area.contains_title_strip(self.x, self.y, self.width, TITLE_HEIGHT)
    }

    fn placement(&self, monitor: &Monitor) -> Placement {
        Placement {
            position: (
                (f64::from(monitor.identity.position.0) + self.x * monitor.scale).round() as i32,
                (f64::from(monitor.identity.position.1) + self.y * monitor.scale).round() as i32,
            ),
            size: (
                (self.width * monitor.scale).round() as u32,
                (self.height * monitor.scale).round() as u32,
            ),
            scale: monitor.scale,
        }
    }

    pub fn enlarged(
        &self,
        width: f64,
        height: f64,
        border: (f64, f64),
        monitor: &Monitor,
    ) -> Option<Placement> {
        if !self.valid()
            || !monitor.valid()
            || !width.is_finite()
            || !height.is_finite()
            || width <= 0.0
            || height <= 0.0
            || !border.0.is_finite()
            || !border.1.is_finite()
        {
            return None;
        }
        let area = ScreenRect {
            width: monitor.work_area.width - border.0.max(0.0),
            height: monitor.work_area.height - border.1.max(0.0),
            ..monitor.work_area
        };
        if area.width < MIN_WIDTH || area.height < MIN_HEIGHT {
            return None;
        }
        let width = width.max(self.width).clamp(MIN_WIDTH, area.width);
        let height = height.max(self.height).clamp(MIN_HEIGHT, area.height);
        Some(
            Self {
                x: self.x + (self.width - width) / 2.0,
                y: self.y + (self.height - height) / 2.0,
                width,
                height,
                ..self.clone()
            }
            .clamped(area)
            .placement(monitor),
        )
    }

    pub fn for_save(
        minimized: bool,
        owner_minimized: bool,
        fullscreen: bool,
        sample: impl FnOnce() -> Option<Self>,
    ) -> Option<Self> {
        if minimized || owner_minimized || fullscreen {
            return None;
        }
        sample().filter(Self::valid)
    }
}

/// The logical size a fixed palette is given: its measured width on every platform, even one wider
/// than the work area (owner decision, 1.2.3), and its height capped at the work area's. On Linux
/// the Main toolbar is not narrowed to the screen or given a sideways scrollbar; it may run off the
/// screen's edge, and the user drags it.
pub(super) fn toolset_logical_size(size: (f64, f64), area: ScreenRect) -> (f64, f64) {
    (size.0, size.1.min(area.height))
}

/// Where and how large a fixed palette's content fit puts it on a monitor, from its physical outer
/// origin and its measured content size. `edges` are the palette window's visible-frame edges
/// (physical, [`VisibleFrameEdges`]; [`VisibleFrameEdges::NONE`] on macOS and Linux), which the
/// work-area clamp judges by ([`toolset_position_in_work_area`]).
pub(super) fn toolset_content_placement(
    position: (i32, i32),
    size: (f64, f64),
    scale: f64,
    area: ScreenRect,
    physical_size: Option<tauri::PhysicalSize<u32>>,
    edges: VisibleFrameEdges,
) -> Placement {
    let position =
        logical_toolset_position_from_physical(f64::from(position.0), f64::from(position.1), scale);
    let (width, height, size) = if let Some(physical) = physical_size {
        // Windows content arrives in device pixels at the webview's ratio. The monitor scale
        // is still the conversion for placement. Cap against the current monitor in case it
        // changed since the page measured the work area.
        let height = physical.height.min((area.height * scale).round() as u32);
        (
            f64::from(physical.width) / scale,
            f64::from(height) / scale,
            (physical.width, height),
        )
    } else {
        let (width, height) = toolset_logical_size(size, area);
        // Linux: round the physical size up, never to nearest. At a fractional scale rounding could
        // leave the window a fraction of a CSS pixel smaller than the content it was asked to fit,
        // and WebKitGTK then shows a scrollbar (GitHub #304, 150%).
        #[cfg(target_os = "linux")]
        let physical = super::palette_fit_math::physical_size_covering((width, height), scale);
        #[cfg(not(target_os = "linux"))]
        let physical = {
            let size = tauri::LogicalSize::new(width, height).to_physical::<u32>(scale);
            (size.width, size.height)
        };
        (width, height, physical)
    };
    let position =
        toolset_position_in_work_area(position, width, height, area, edges.logical(scale));
    let position = tauri::LogicalPosition::new(position.x, position.y).to_physical::<i32>(scale);
    Placement {
        position: (position.x, position.y),
        size,
        scale,
    }
}

/// The work-area clamp of a fixed palette at outer `position` with a `width` x `height` client area
/// (logical, like `area`), judged by its VISIBLE frame (`edges`, [`LogicalFrameEdges`]): a palette
/// whose grip rail can be grabbed keeps its place; any other is moved just far enough that its
/// visible frame lies inside `area`. The result is an outer position.
///
/// windows-toolbar-clamp-outer-vs-visible-frame (1.2.5, Windows 3304 x 2414 at 200%): the outer
/// origin includes the invisible resize border (11 px left of the visible frame), and the visible
/// frame is 4 px wider and taller than the client area. Judged by the outer origin with the client
/// size, a Main toolbar whose visible frame was exactly the work area's width, pinned at outer -11
/// (visible 0), read as having its grip rail off screen and was moved to outer 0, its visible frame
/// then 11 px past the right edge; and a toolbar the clamp moved ended at outer 3304 - client,
/// its visible frame 15 px past the right edge. On macOS and Linux the edges are
/// [`LogicalFrameEdges::NONE`] and the visible frame is the outer origin with the client size.
///
/// A palette whose visible frame is wider than the work area keeps today's placement horizontally
/// (its outer origin at the work area's left edge; ledger windows-main-toolbar-wider-than-screen,
/// 1.3); its grip rail is still judged where it is visible.
pub(super) fn toolset_position_in_work_area(
    position: ToolsetWindowPosition,
    width: f64,
    height: f64,
    area: ScreenRect,
    edges: LogicalFrameEdges,
) -> ToolsetWindowPosition {
    // A palette the user left partly off-screen keeps its place while its grip rail (and the
    // close control at its top) can still be grabbed, where it is visible.
    let visible = edges.visible_position(position);
    if area.contains_grip_rail(visible.x, visible.y) {
        return position;
    }
    let edges = edges.within_width(width, area.width);
    // Pin oversized palettes to the top-left of the work area. A fixed palette keeps its natural
    // size (owner decision, 1.2.3), so its own size is the minimum.
    let visible = edges.visible_position(position);
    let (width, height) = edges.visible_size((width, height));
    let frame = ScreenRect::new(visible.x, visible.y, width, height);
    match fit_frame_in_work_area(frame, area, (width, height)) {
        Some(fitted) => edges.outer_position(ToolsetWindowPosition {
            x: fitted.x,
            y: fitted.y,
        }),
        None => position,
    }
}

/// How far (logical points) a frame may stick out of its work area and still count as inside it:
/// physical rounding at fractional scales.
const RESCALE_INSIDE_TOLERANCE: f64 = 1.0;

/// Which rule keeps a fixed palette inside its work area ([`toolset_position_after_rescale`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum InsideRule {
    /// A UI scale change grew the palette from this client size (physical pixels): it moves only
    /// if it lay inside the work area at that size.
    Rescaled((u32, u32)),
    /// The palette is opening: created (also after a restart) or reopened. Owner rule (1.2.5): a
    /// toolbar may be wide but never opens partly hidden, so it moves whenever it runs past the
    /// work area, wherever the user left it.
    Opening,
}

/// Where a fixed palette goes when a content fit follows a UI scale change (Windows: the page
/// ratio moved, for example with the Text size setting) or when it opens, or `None` to keep the
/// placement [`toolset_content_placement`] gave it.
///
/// [`toolset_position_in_work_area`] keeps a palette in place while its grip rail is on screen, so
/// a toolbar that grows past the bottom or right edge of the work area after a rescale was never
/// brought back (ChemDraft 1.2.5, display 200%, Text 125% -> 150%: the Text toolbar ended 30 px and
/// the Art toolbar 102 px below the work area). Rule: if the palette at `position` no longer lies
/// inside `area` at the size `placement` gives it, move it up/left just far enough to fit
/// ([`fit_frame_in_work_area`]; one larger than the work area starts at its top-left). With
/// [`InsideRule::Rescaled`] it moves only if it lay inside `area` at its size from before: a
/// palette that already ran past the work area before it grew (the user left it partly off-screen)
/// keeps its place. With [`InsideRule::Opening`] it moves whenever it runs past. Like every other
/// move ChemDraft makes, the move keeps the palette's title strip (its grip rail and close control)
/// out from under `toolbar`, the Main toolbar ([`super::toolset_fit::frame_clear_of_toolbar`], as
/// the Windows recovery does). Where the spot below Main would run the palette past the work area,
/// a spot inside it with the title strip above Main comes first
/// ([`position_with_title_above_toolbar`]).
///
/// `position` and the rescale size are physical, in `placement.scale`, like `placement`; `area` is
/// that monitor's logical work area and `toolbar` is in the same logical space. The result is a
/// physical outer position.
pub(super) fn toolset_position_after_rescale(
    position: (i32, i32),
    rule: InsideRule,
    placement: &Placement,
    area: ScreenRect,
    toolbar: Option<ScreenRect>,
) -> Option<(i32, i32)> {
    let scale = placement.scale;
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let start =
        logical_toolset_position_from_physical(f64::from(position.0), f64::from(position.1), scale);
    let logical = |size: u32| f64::from(size) / scale;
    let inside = |frame: &ScreenRect| frame_inside_area(frame, area);
    if let InsideRule::Rescaled(previous_size) = rule {
        if previous_size.0 == 0 || previous_size.1 == 0 {
            return None;
        }
        let before = ScreenRect::new(
            start.x,
            start.y,
            logical(previous_size.0),
            logical(previous_size.1),
        );
        if !inside(&before) {
            return None;
        }
    }
    let (width, height) = (logical(placement.size.0), logical(placement.size.1));
    let after = ScreenRect::new(start.x, start.y, width, height);
    // Exact in physical pixels, as the Main toolbar's sideways step: a grown frame a pixel past the
    // work area is not inside (the tolerance is for where it lay before it grew). With a logical
    // point of tolerance here, Main with a 154 px visible frame at y 2166 on a work area ending at
    // 2318 (200%) read as inside and kept its visible bottom at 2320.
    if frame_inside_physical_area(position, placement.size, area, scale) {
        return None;
    }
    let fitted = fit_frame_in_work_area(after, area, (width, height))?;
    let fitted = ToolsetWindowPosition {
        x: fitted.x,
        y: fitted.y,
    };
    let fitted = match toolbar {
        Some(toolbar) => {
            fixed_position_clear_of_toolbar(fitted, (width, height), area, toolbar, scale)
        }
        None => fitted,
    };
    let moved = tauri::LogicalPosition::new(fitted.x, fitted.y).to_physical::<i32>(scale);
    let moved = position_exactly_inside((moved.x, moved.y), placement.size, area, scale);
    (moved != position).then_some(moved)
}

/// The work area's left, top, right and bottom edges in physical pixels at `scale` (right and
/// bottom exclusive), or `None` when an input is unusable.
fn physical_area_rect(area: ScreenRect, scale: f64) -> Option<(i64, i64, i64, i64)> {
    let (left, right) = physical_area_edges(area, scale)?;
    if !area.y.is_finite() || !area.height.is_finite() {
        return None;
    }
    let top = (area.y * scale).round();
    let bottom = ((area.y + area.height) * scale).round();
    (bottom >= top).then_some((left, top as i64, right, bottom as i64))
}

/// Whether a frame at physical `position` with physical `size` lies inside `area` (logical, at
/// `scale`) to the pixel, with no tolerance.
fn frame_inside_physical_area(
    position: (i32, i32),
    size: (u32, u32),
    area: ScreenRect,
    scale: f64,
) -> bool {
    let Some((left, top, right, bottom)) = physical_area_rect(area, scale) else {
        return false;
    };
    let (x, y) = (i64::from(position.0), i64::from(position.1));
    x >= left && y >= top && x + i64::from(size.0) <= right && y + i64::from(size.1) <= bottom
}

/// A frame at physical `position` with physical `size`, moved onto `area`'s physical edges (`area`
/// logical, at `scale`) on each axis where it fits but runs past by no more than
/// [`RESCALE_INSIDE_TOLERANCE`]: physical rounding of a logical placement, which must not leave a
/// palette a pixel past the work area. A frame larger than the work area, or one running past
/// further on purpose (a palette whose lower edge the toolbar clearance leaves below the work area
/// so its title strip stays clear of Main), keeps its position on that axis.
fn position_exactly_inside(
    position: (i32, i32),
    size: (u32, u32),
    area: ScreenRect,
    scale: f64,
) -> (i32, i32) {
    let Some((left, top, right, bottom)) = physical_area_rect(area, scale) else {
        return position;
    };
    let allowance = (RESCALE_INSIDE_TOLERANCE * scale).ceil() as i64;
    let axis = |start: i32, length: u32, low: i64, high: i64| {
        let (begin, length) = (i64::from(start), i64::from(length));
        if length == 0 || length > high - low {
            return start;
        }
        let inside = begin.clamp(low, high - length);
        if (inside - begin).abs() <= allowance {
            i32::try_from(inside).unwrap_or(start)
        } else {
            start
        }
    };
    (
        axis(position.0, size.0, left, right),
        axis(position.1, size.1, top, bottom),
    )
}

/// Where a window's visible frame lies against its outer origin and client size, in physical
/// pixels: at outer (`x`, `y`) with client size `w` x `h` it is visible from `x + left` to
/// `x + left + w + right` and from `y + top` to `y + top + h + bottom` (the physical form of
/// `monitor_query::VisibleFrameInsets`).
///
/// On Windows the outer position (Tauri's `outer_position`, `GetWindowRect`) includes the invisible
/// resize border, and the visible border adds a little around the client area: the Main toolbar
/// at 200% sat at outer x 39 with its visible frame from 50, 3269 px wide around a 3265 px client
/// area (left 11, right 4), and at outer y 2168 with its visible frame from 2168, 154 px tall around
/// a 150 px client area (top 0, bottom 4). macOS and Linux draw these borderless windows with no
/// separate frame: [`VisibleFrameEdges::NONE`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct VisibleFrameEdges {
    /// From the outer origin to the visible frame's left edge.
    pub left: i32,
    /// From the outer origin to the visible frame's top edge.
    pub top: i32,
    /// How much wider the visible frame is than the client area.
    pub right: i32,
    /// How much taller the visible frame is than the client area.
    pub bottom: i32,
}

impl VisibleFrameEdges {
    /// The visible frame is the client area at the outer origin.
    pub const NONE: Self = Self {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };

    /// The visible frame's left and right edges (physical, right exclusive) of a window at outer
    /// `x` with client width `width`.
    pub fn span(self, x: i32, width: u32) -> (i64, i64) {
        let left = i64::from(x) + i64::from(self.left);
        (left, left + i64::from(self.visible_width(width)))
    }

    /// The visible frame (left, top, right, bottom; physical, right and bottom exclusive) of a
    /// window at outer `position` with client size `size`, for the decision logs.
    pub fn rect(self, position: (i32, i32), size: (u32, u32)) -> (i64, i64, i64, i64) {
        let (left, right) = self.span(position.0, size.0);
        let top = i64::from(position.1) + i64::from(self.top);
        (
            left,
            top,
            right,
            top + i64::from(self.visible_height(size.1)),
        )
    }

    /// Which frame a decision with these edges judges, for the decision logs: `visible` when the
    /// window has a frame outside its client area (Windows), `outer` when it has none.
    pub fn judged(self) -> &'static str {
        if self == Self::NONE {
            "outer"
        } else {
            "visible"
        }
    }

    /// The visible frame's top-left for a window at outer `position`.
    pub fn visible_position(self, position: (i32, i32)) -> (i32, i32) {
        (
            position.0.saturating_add(self.left),
            position.1.saturating_add(self.top),
        )
    }

    /// The outer position for a visible frame at `visible` ([`Self::visible_position`] undone).
    fn outer_position(self, visible: (i32, i32)) -> (i32, i32) {
        (
            visible.0.saturating_sub(self.left),
            visible.1.saturating_sub(self.top),
        )
    }

    /// The visible frame's width for a client area `width` wide. An unusable width (0) stays
    /// unusable, and the visible frame is never narrower than one pixel.
    fn visible_width(self, width: u32) -> u32 {
        grown_length(width, self.right)
    }

    /// The visible frame's height for a client area `height` tall, as [`Self::visible_width`].
    fn visible_height(self, height: u32) -> u32 {
        grown_length(height, self.bottom)
    }

    /// The visible frame's size for a client area of `size`.
    fn visible_size(self, size: (u32, u32)) -> (u32, u32) {
        (self.visible_width(size.0), self.visible_height(size.1))
    }

    /// These edges in logical points at `scale` (the window's), for the logical work-area clamp.
    /// An unusable scale gives [`LogicalFrameEdges::NONE`].
    pub fn logical(self, scale: f64) -> LogicalFrameEdges {
        if !scale.is_finite() || scale <= 0.0 {
            return LogicalFrameEdges::NONE;
        }
        LogicalFrameEdges {
            left: f64::from(self.left) / scale,
            top: f64::from(self.top) / scale,
            right: f64::from(self.right) / scale,
            bottom: f64::from(self.bottom) / scale,
        }
    }

    /// These edges for a window `width` physical pixels wide (client) on `area` at `scale`: with no
    /// horizontal edges when its visible frame is wider than the work area, so such a palette
    /// keeps today's placement horizontally (ledger windows-main-toolbar-wider-than-screen, 1.3).
    fn within_width(self, width: u32, area: ScreenRect, scale: f64) -> Self {
        match physical_area_edges(area, scale) {
            Some((left, right)) if i64::from(self.visible_width(width)) > right - left => Self {
                left: 0,
                right: 0,
                ..self
            },
            _ => self,
        }
    }
}

/// A client length grown by a frame's `extra` length: an unusable length (0) stays unusable, and the
/// result is never shorter than one pixel.
fn grown_length(length: u32, extra: i32) -> u32 {
    if length == 0 {
        return 0;
    }
    let grown = i64::from(length) + i64::from(extra);
    u32::try_from(grown.max(1)).unwrap_or(u32::MAX)
}

/// [`VisibleFrameEdges`] in one monitor's logical points ([`VisibleFrameEdges::logical`]), for the
/// work-area clamp ([`toolset_position_in_work_area`]).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct LogicalFrameEdges {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

impl LogicalFrameEdges {
    /// The visible frame is the client area at the outer origin (macOS, Linux, and a palette whose
    /// window is not built yet).
    pub const NONE: Self = Self {
        left: 0.0,
        top: 0.0,
        right: 0.0,
        bottom: 0.0,
    };

    pub(super) fn visible_position(self, position: ToolsetWindowPosition) -> ToolsetWindowPosition {
        ToolsetWindowPosition {
            x: position.x + self.left,
            y: position.y + self.top,
        }
    }

    pub(super) fn outer_position(self, visible: ToolsetWindowPosition) -> ToolsetWindowPosition {
        ToolsetWindowPosition {
            x: visible.x - self.left,
            y: visible.y - self.top,
        }
    }

    pub(super) fn visible_size(self, size: (f64, f64)) -> (f64, f64) {
        (size.0 + self.right, size.1 + self.bottom)
    }

    /// As [`VisibleFrameEdges::within_width`], in logical points: no horizontal edges when the
    /// visible frame of a client area `width` wide is wider than a work area `area_width` wide.
    pub(super) fn within_width(self, width: f64, area_width: f64) -> Self {
        if width + self.right > area_width {
            Self {
                left: 0.0,
                right: 0.0,
                ..self
            }
        } else {
            self
        }
    }
}

/// Which fixed palette a keep-inside move is for ([`fixed_position_after_refit`]), with its
/// window's visible-frame edges: the keep-inside rule judges every palette's visible frame, not
/// the outer origin with the client size.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum RefitPalette {
    /// The Main toolbar: the keep-inside rule and its sideways step.
    Main(VisibleFrameEdges),
    /// Any other fixed palette: the keep-inside rule alone.
    Other(VisibleFrameEdges),
}

impl RefitPalette {
    pub fn is_main(self) -> bool {
        matches!(self, Self::Main(_))
    }

    /// The palette window's visible-frame edges.
    pub fn visible_edges(self) -> VisibleFrameEdges {
        match self {
            Self::Main(edges) | Self::Other(edges) => edges,
        }
    }
}

/// Where a fixed palette goes after a content fit or recovery under a keep-inside `rule`, or `None`
/// to keep the placement it was given: [`toolset_position_after_rescale`], and for the Main
/// toolbar a horizontal move on top of it.
///
/// windows-main-refit-not-clamped-horizontally (1.2.5, screen 3304 x 2414 physical at 200%, Text
/// 100% -> 125% live, only Main open): Main grew from 2616 x 124 to 3269 x 154 at x 50 and ended at
/// 3319, 15 px past the screen's right edge, cutting off its last buttons. The keep-inside rule
/// judges a rescale by the whole frame before it grew ([`InsideRule::Rescaled`]): a frame that was
/// outside the work area on either axis before (Main's top a few pixels above the work area) keeps
/// its place, so the right edge was never corrected. Owner rule: a toolbar may be wide but never
/// partly hidden by ChemDraft's own growth. So a Main toolbar that lay fully inside the work area
/// horizontally at its size from before the rescale (our growth pushed it out), whose grown width
/// fits the work area, and that now runs past its left or right edge moves sideways just far
/// enough to end exactly inside it. The move starts from where the rule left it, or else from the
/// placement it was given (the work-area clamp's result), so the clamp's vertical correction stays.
///
/// Main stays where it is when the user put it partly past a left or right edge, or across two
/// monitors, before it grew (their placement wins), when it is wider than the work area (ledger
/// windows-main-toolbar-wider-than-screen, 1.3), and when it is opening (the opening rule already
/// brings it inside). Other palettes keep the rule alone.
///
/// Every palette is judged by its VISIBLE frame ([`VisibleFrameEdges`], carried by
/// [`RefitPalette`]): the rule and Main's sideways step run with its position and sizes shifted
/// from the outer origin and client size to the visible frame, and the result is shifted back to an
/// outer position. Round 2 compared the outer origin with the client width: on the Windows hands-on
/// (12-13, same screen) Main at outer x 39 (visible 50) grew to a 3265 px client area, 39 + 3265 =
/// 3304 read as fitting, and its visible frame stayed at 50..3319, 15 px past the edge, with nothing
/// moved and so nothing logged. Round 3 (8e5746cb) shifted Main's horizontal edges only: Main at
/// visible (50, 2187)-(2666, 2311), grown by Text 100% -> 125% to a 3265 x 150 client area, moved to
/// outer y 2318 - 150 = 2168, its visible frame (35, 2168)-(3304, 2322) 4 px past the work area's
/// bottom (2318); it now moves to outer y 2164, visible bottom 2318. Other palettes still judged the
/// outer origin and client size, so a toolbar the rule moved left ended at outer 3304 - client, its
/// visible frame 15 px past the right edge (windows-toolbar-clamp-outer-vs-visible-frame).
///
/// A palette other than Main whose visible frame is wider than the work area keeps today's
/// placement horizontally (its outer origin judged, [`VisibleFrameEdges::within_width`]); Main
/// already judged its visible frame there, and still does.
///
/// Arguments and result as for [`toolset_position_after_rescale`]; `placement.position` is the
/// position the palette gets when this returns `None`.
pub(super) fn fixed_position_after_refit(
    position: (i32, i32),
    rule: InsideRule,
    placement: &Placement,
    area: ScreenRect,
    toolbar: Option<ScreenRect>,
    palette: RefitPalette,
) -> Option<(i32, i32)> {
    let edges = match palette {
        RefitPalette::Main(edges) => edges,
        RefitPalette::Other(edges) => edges.within_width(placement.size.0, area, placement.scale),
    };
    // Everything below is in the visible frame's space.
    let position = edges.visible_position(position);
    let rule = match rule {
        InsideRule::Rescaled(size) => InsideRule::Rescaled(edges.visible_size(size)),
        InsideRule::Opening => InsideRule::Opening,
    };
    let placement = Placement {
        position: edges.visible_position(placement.position),
        size: edges.visible_size(placement.size),
        scale: placement.scale,
    };
    let moved = toolset_position_after_rescale(position, rule, &placement, area, toolbar);
    let moved = match rule {
        InsideRule::Rescaled(previous)
            if palette.is_main()
                && inside_horizontally_before_rescale(
                    position.0,
                    previous.0,
                    placement.scale,
                    area,
                ) =>
        {
            let start = moved.unwrap_or(placement.position);
            main_toolbar_x_inside(start.0, placement.size.0, placement.scale, area)
                .map(|x| (x, start.1))
                .or(moved)
        }
        _ => moved,
    };
    moved.map(|visible| edges.outer_position(visible))
}

/// The work area's left and right edges in physical pixels at `scale`, or `None` when an input is
/// unusable.
fn physical_area_edges(area: ScreenRect, scale: f64) -> Option<(i64, i64)> {
    if !scale.is_finite() || scale <= 0.0 || !area.x.is_finite() || !area.width.is_finite() {
        return None;
    }
    let left = (area.x * scale).round();
    let right = ((area.x + area.width) * scale).round();
    (right >= left).then_some((left as i64, right as i64))
}

/// Whether a frame at physical `x`, `width` physical pixels wide (its width from before a
/// rescale), lay inside `area` horizontally, give or take [`RESCALE_INSIDE_TOLERANCE`] (physical
/// rounding at fractional scales, as [`frame_inside_area`]).
fn inside_horizontally_before_rescale(x: i32, width: u32, scale: f64, area: ScreenRect) -> bool {
    if width == 0 || !scale.is_finite() || scale <= 0.0 {
        return false;
    }
    let start = f64::from(x) / scale;
    let end = start + f64::from(width) / scale;
    start >= area.x - RESCALE_INSIDE_TOLERANCE
        && end <= area.x + area.width + RESCALE_INSIDE_TOLERANCE
}

/// The Main toolbar's half of [`fixed_position_after_refit`]: physical `x` moved sideways just far
/// enough that a frame `width` physical pixels wide ends exactly inside `area` (no tolerance, so
/// it never ends a pixel past an edge), or `None` when it already does, it is wider than `area`, or
/// an input is unusable.
fn main_toolbar_x_inside(x: i32, width: u32, scale: f64, area: ScreenRect) -> Option<i32> {
    let (left, right) = physical_area_edges(area, scale)?;
    let width = i64::from(width);
    if width == 0 || width > right - left {
        return None;
    }
    let start = i64::from(x);
    if start >= left && start + width <= right {
        return None;
    }
    i32::try_from(start.clamp(left, right - width)).ok()
}

/// Whether `frame` lies inside `area`, give or take [`RESCALE_INSIDE_TOLERANCE`].
fn frame_inside_area(frame: &ScreenRect, area: ScreenRect) -> bool {
    frame_inside_area_within(frame, area, RESCALE_INSIDE_TOLERANCE)
}

/// Whether `frame` lies inside `area` (both logical, at `scale`) to the physical pixel: half a
/// physical pixel absorbs floating-point error in the logical values, never a whole pixel past an
/// edge. An unusable scale falls back to [`frame_inside_area`].
fn frame_inside_area_exactly(frame: &ScreenRect, area: ScreenRect, scale: f64) -> bool {
    if !scale.is_finite() || scale <= 0.0 {
        return frame_inside_area(frame, area);
    }
    frame_inside_area_within(frame, area, 0.5 / scale)
}

/// Whether `frame` lies inside `area`, give or take `tolerance` (logical points).
fn frame_inside_area_within(frame: &ScreenRect, area: ScreenRect, tolerance: f64) -> bool {
    frame.x >= area.x - tolerance
        && frame.y >= area.y - tolerance
        && frame.x + frame.width <= area.x + area.width + tolerance
        && frame.y + frame.height <= area.y + area.height + tolerance
}

/// A fixed palette ChemDraft moved to `position` (logical, like `area` and `toolbar`), with its
/// title strip kept out from under `toolbar` ([`super::toolset_fit::frame_clear_of_toolbar`]). Only
/// the title strip has to stay clear of Main: a spot below Main that clips the palette comes after
/// one in the work area with the strip above Main ([`position_with_title_above_toolbar`]). The keep-
/// inside rule uses it, and so does the Windows opening clamp after a work-area clamp that already
/// brought the palette inside (win-toolbar-fit-edge-cases). Whether the spot below Main holds the
/// whole frame is judged to the physical pixel at `scale` (the monitor's), so a frame a pixel past
/// the work area there goes above Main when it fits.
pub(super) fn fixed_position_clear_of_toolbar(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    area: ScreenRect,
    toolbar: ScreenRect,
    scale: f64,
) -> ToolsetWindowPosition {
    let (width, height) = size;
    let (cleared, _, _, _) = super::toolset_fit::frame_clear_of_toolbar(
        position,
        size,
        false,
        area,
        toolbar,
        super::TOOLSET_TITLE_HEIGHT,
        0.0,
    );
    if frame_inside_area_exactly(
        &ScreenRect::new(cleared.x, cleared.y, width, height),
        area,
        scale,
    ) {
        cleared
    } else {
        position_with_title_above_toolbar(
            position,
            size,
            area,
            toolbar,
            super::TOOLSET_TITLE_HEIGHT,
        )
        .unwrap_or(cleared)
    }
}

/// A fixed palette's position inside `area` with its title strip (`title_height` high) above
/// `toolbar`, nearest to `position`; `None` when no such position fits the whole frame. Its body
/// may lie under the toolbar; its grip rail and close control stay clear of it.
///
/// win-toolbar-fit-edge-cases (CodeRabbit on #684): a 641 x 900 toolbar opening at (200, 140) on a
/// 1920 x 1032 work area, with Main at y 125-200, went below Main to y 200 and ran 68 points past the
/// work area, while y 103 holds it whole with its grip rail above Main.
fn position_with_title_above_toolbar(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    area: ScreenRect,
    toolbar: ScreenRect,
    title_height: f64,
) -> Option<ToolsetWindowPosition> {
    let (width, height) = size;
    // RESCALE_INSIDE_TOLERANCE absorbs physical rounding, as on a toolbar the fit pinned to the
    // right edge at a fractional scale.
    if position.x < area.x - RESCALE_INSIDE_TOLERANCE
        || position.x + width > area.x + area.width + RESCALE_INSIDE_TOLERANCE
    {
        return None;
    }
    let lowest = (toolbar.y - title_height).min(area.y + area.height - height);
    (lowest >= area.y - RESCALE_INSIDE_TOLERANCE).then(|| ToolsetWindowPosition {
        x: position.x,
        y: position.y.clamp(lowest.min(area.y), lowest),
    })
}

/// Keep a window frame inside its monitor's work area (the screen without the taskbar, Dock and
/// menu bar), the one rule panels, toolbars, inspectors, dialogs and the document window share.
///
/// Size first, then position, on each axis: the size is capped at the work area's extent and then
/// raised to `min_size`. A frame that now fits is moved just far enough to lie inside the work area;
/// one still larger than it starts at the work area's start edge (left, top), so its title bar, grip
/// rail and close control stay on screen while its far end runs past.
///
/// `frame`, `area` and `min_size` are all in one monitor's logical units; convert the result to
/// physical pixels afterwards with that same monitor's scale. `None` when an input is not finite, a
/// minimum is negative, or the work area has no width or height.
pub(super) fn fit_frame_in_work_area(
    frame: ScreenRect,
    area: ScreenRect,
    min_size: (f64, f64),
) -> Option<ScreenRect> {
    let finite = [
        frame.x,
        frame.y,
        frame.width,
        frame.height,
        area.x,
        area.y,
        area.width,
        area.height,
        min_size.0,
        min_size.1,
    ]
    .iter()
    .all(|n| n.is_finite());
    if !finite || min_size.0 < 0.0 || min_size.1 < 0.0 || area.width <= 0.0 || area.height <= 0.0 {
        return None;
    }
    let (x, width) = fit_axis(frame.x, frame.width, area.x, area.width, min_size.0);
    let (y, height) = fit_axis(frame.y, frame.height, area.y, area.height, min_size.1);
    Some(ScreenRect::new(x, y, width, height))
}

/// Whether no part of `frame` lies on any of `work_areas` (all in one coordinate space): the
/// toolbar is completely off-screen, with nothing left to grab (ledger
/// toolbar-offscreen-first-launch, Windows: the Main toolbar came up at physical (-856, 398), off
/// every work area, and that frame was saved over the good stored one). A frame that touches an
/// area only along an edge has nothing on it either. With no work area known (no monitor
/// information) nothing can be judged, so this is `false` and callers keep their behavior. A
/// frame with only a part off-screen is never off every work area: partly off-screen palettes keep
/// their rules (the grip rail, and the wide-palette exception).
pub(super) fn frame_lies_off_every_work_area(frame: ScreenRect, work_areas: &[ScreenRect]) -> bool {
    let finite = [frame.x, frame.y, frame.width, frame.height]
        .iter()
        .all(|n| n.is_finite());
    finite
        && frame.width > 0.0
        && frame.height > 0.0
        && !work_areas.is_empty()
        && work_areas
            .iter()
            .all(|area| frame.overlap_area(area) <= 0.0)
}

/// One axis of [`fit_frame_in_work_area`]: the fitted start and size.
fn fit_axis(start: f64, size: f64, area_start: f64, area_size: f64, minimum: f64) -> (f64, f64) {
    let size = size.min(area_size).max(minimum);
    let start = if size <= area_size {
        start.clamp(area_start, area_start + (area_size - size))
    } else {
        area_start
    };
    (start, size)
}

/// The document window's normal frame on `area` (its monitor's logical work area): the `saved`
/// frame, or without one the `default_content` size centered on the work area, fitted with
/// [`fit_frame_in_work_area`] so the window, title bar included, starts inside the work area.
///
/// Frames in and out are the outer top-left plus the content size, in logical points, the form
/// `set_position`/`set_size` take and the saved frame keeps. `insets` are the window's visible-frame
/// insets (left, top, right, bottom; `VisibleFrameInsets` in monitor_query.rs): placed at (x, y)
/// with content (w, h), the visible frame spans `x + left .. x + left + w + right` and
/// `y + top .. y + top + h + bottom`. It is the visible frame that is fitted, with `min_content`
/// plus the insets as its minimum. `None` when an input cannot be fitted.
#[cfg(any(not(target_os = "linux"), test))]
pub(super) fn document_window_frame(
    saved: Option<ScreenRect>,
    default_content: (f64, f64),
    min_content: (f64, f64),
    insets: (f64, f64, f64, f64),
    area: ScreenRect,
) -> Option<ScreenRect> {
    let (left, top, right, bottom) = insets;
    if ![left, top, right, bottom].iter().all(|n| n.is_finite()) {
        return None;
    }
    let visible = match saved {
        Some(frame) => ScreenRect::new(
            frame.x + left,
            frame.y + top,
            frame.width + right,
            frame.height + bottom,
        ),
        None => {
            let width = default_content.0 + right;
            let height = default_content.1 + bottom;
            ScreenRect::new(
                area.x + (area.width - width) / 2.0,
                area.y + (area.height - height) / 2.0,
                width,
                height,
            )
        }
    };
    let minimum = (min_content.0 + right, min_content.1 + bottom);
    let fitted = fit_frame_in_work_area(visible, area, minimum)?;
    Some(ScreenRect::new(
        fitted.x - left,
        fitted.y - top,
        fitted.width - right,
        fitted.height - bottom,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) fn monitor(position: (i32, i32), scale: f64) -> Monitor {
        Monitor {
            identity: MonitorIdentity {
                name: Some("display".into()),
                position,
                size: (1920, 1600),
            },
            scale,
            work_area: ScreenRect::new(0.0, 25.0, 1920.0 / scale, 1600.0 / scale - 25.0),
        }
    }
    fn frame(monitor: &Monitor) -> Frame {
        Frame {
            monitor: monitor.identity.clone(),
            x: 100.0,
            y: 80.0,
            width: 600.0,
            height: 500.0,
        }
    }

    #[test]
    fn first_placement_centers_over_the_owner_and_recovers_an_unreachable_title() {
        let size = default_size(None, None);
        let display = monitor((0, 0), 1.0);
        assert_eq!(
            Frame::first_placement((200, 140), (1000, 800), size, &display),
            Some(Placement {
                position: (510, 280),
                size: (380, 520),
                scale: 1.0,
            })
        );
        // A reachable title lets the centered panel extend past an edge.
        assert_eq!(
            Frame::first_placement((-100, 140), (380, 800), size, &display)
                .unwrap()
                .position,
            (-100, 280)
        );
        assert_eq!(
            Frame::first_placement((0, 25), (300, 300), size, &display)
                .unwrap()
                .position,
            (0, 25)
        );

        let display = monitor((-1920, -100), 2.0);
        assert_eq!(
            Frame::first_placement((-1720, 100), (1400, 1200), size, &display),
            Some(Placement {
                position: (-1400, 180),
                size: (760, 1040),
                scale: 2.0,
            })
        );
    }

    #[test]
    fn upper_realistic_8k_panel_frame_is_preserved_without_a_fixed_size_cap() {
        let m = Monitor {
            identity: MonitorIdentity {
                name: Some("Synthetic 8K".into()),
                position: (0, 0),
                size: (7680, 4320),
            },
            scale: 1.0,
            work_area: ScreenRect::new(0.0, 0.0, 7680.0, 4320.0),
        };
        let frame = Frame::from_physical((0, 0), (7680, 4320), &m).unwrap();
        let placement = frame.restore(&[m]).unwrap();
        assert_eq!(placement.position, (0, 0));
        assert_eq!(placement.size, (7680, 4320));
    }

    #[test]
    fn mixed_scale_frames_round_trip_without_ambiguous_absolute_logical_coordinates() {
        for origin in [(1920, 0), (-1920, -100), (0, 0)] {
            for scale in [1.0, 1.5, 2.0] {
                let m = monitor(origin, scale);
                let expected = frame(&m);
                let physical = expected.restore(std::slice::from_ref(&m)).unwrap();
                assert_eq!(
                    Frame::from_physical(physical.position, physical.size, &m),
                    Some(expected)
                );
            }
        }
        let primary = monitor((0, 0), 1.0);
        let secondary = monitor((1920, 0), 2.0);
        let saved = Frame::from_physical((2200, 160), (1200, 1000), &secondary).unwrap();
        assert_eq!(saved.x, 140.0);
        assert_eq!(
            saved.restore(&[primary, secondary]).unwrap().position,
            (2200, 160)
        );
    }

    #[test]
    fn reopening_preserves_a_reachable_frame_with_edges_outside_the_work_area() {
        for scale in [1.0, 1.5, 2.0] {
            let mut destination = monitor((-1920, 0), scale);
            destination.work_area = ScreenRect::new(0.0, 0.0, 950.0, 660.0);
            let saved = Frame {
                x: 286.0,
                y: 90.0,
                width: 940.0,
                height: 660.0,
                ..frame(&destination)
            };
            let expected = Placement {
                position: (-1920 + (286.0 * scale) as i32, (90.0 * scale) as i32),
                size: ((940.0 * scale) as u32, (660.0 * scale) as u32),
                scale,
            };
            assert_eq!(
                saved.restore(&[monitor((0, 0), 1.0), destination]),
                Some(expected)
            );
        }
    }

    #[test]
    fn hidden_reopen_applies_a_work_area_correction_without_replaying_a_reachable_origin() {
        let original = monitor((0, 0), 1.0);
        let dragged = Frame {
            x: 250.0,
            y: 160.0,
            width: 940.0,
            height: 660.0,
            ..frame(&original)
        };
        let no_fallback = || panic!("a reachable live title needs no default placement");
        assert_eq!(
            Frame::hidden_reopen(Some(&dragged), std::slice::from_ref(&original), no_fallback),
            None
        );
        let mut reduced = original;
        reduced.work_area = ScreenRect::new(0.0, 24.0, 950.0, 560.0);
        assert_eq!(
            Frame::hidden_reopen(Some(&dragged), &[reduced], no_fallback),
            Some(Placement {
                position: (10, 24),
                size: (940, 560),
                scale: 1.0,
            })
        );
    }

    #[test]
    fn hidden_reopen_recovers_a_title_outside_the_work_area() {
        let mut display = monitor((0, 0), 1.0);
        display.work_area = ScreenRect::new(0.0, 24.0, 950.0, 636.0);
        let fallback = Placement {
            position: (0, 24),
            size: (600, 500),
            scale: 1.0,
        };
        for (x, y) in [
            (-550.0, 100.0),
            (100.0, -100.0),
            (100.0, 0.0),
            (903.0, 632.0),
            (902.0, 633.0),
        ] {
            let live = Frame {
                x,
                y,
                ..frame(&display)
            };
            assert_eq!(
                Frame::hidden_reopen(Some(&live), std::slice::from_ref(&display), || Some(
                    fallback
                )),
                Some(fallback),
            );
        }
        let live = Frame {
            x: 902.0,
            y: 632.0,
            ..frame(&display)
        };
        assert_eq!(
            live.restore(std::slice::from_ref(&display))
                .unwrap()
                .position,
            (902, 632)
        );
        assert_eq!(
            Frame::hidden_reopen(Some(&live), &[display], || panic!("title is reachable")),
            None,
        );
    }

    #[test]
    fn appkit_restore_uses_destination_scale_for_global_origin_and_size() {
        for origin in [(1920, -200), (-1920, 1080), (0, 0)] {
            for scale in [1.0, 1.5, 2.0] {
                let destination = monitor(
                    (
                        (f64::from(origin.0) * scale) as i32,
                        (f64::from(origin.1) * scale) as i32,
                    ),
                    scale,
                );
                let elsewhere = monitor(
                    if origin == (0, 0) { (-2560, 0) } else { (0, 0) },
                    if scale == 1.0 { 2.0 } else { 1.0 },
                );
                let saved = frame(&destination);
                // The enlarged window may now be on any other screen; only the saved frame's
                // destination monitor scale participates in its AppKit conversion.
                let placement = saved.restore_normal(&[elsewhere, destination]).unwrap();
                assert_eq!(
                    placement.appkit_frame(1080.0, (0.0, 0.0)),
                    ScreenRect::new(
                        f64::from(origin.0) + 100.0,
                        1080.0 - f64::from(origin.1) - 80.0 - 500.0,
                        600.0,
                        500.0,
                    )
                );
            }
        }
    }

    #[test]
    fn appkit_frame_preserves_outer_top_left_and_logical_content_size() {
        let placement = Placement {
            position: (4040, -300),
            size: (1200, 1000),
            scale: 2.0,
        };
        assert_eq!(
            placement.appkit_frame(1080.0, (10.0, 28.0)),
            ScreenRect::new(2020.0, 702.0, 610.0, 528.0)
        );
    }

    #[test]
    fn matching_requires_name_and_physical_bounds_and_uses_current_scale() {
        let m = monitor((1920, 0), 2.0);
        let saved = frame(&m);
        let mut changed = m.clone();
        changed.identity.name = Some("other".into());
        assert_eq!(saved.restore(&[changed]), None);
        let mut changed = m.clone();
        changed.identity.size.0 += 1;
        assert_eq!(saved.restore(&[changed]), None);
        assert_eq!(saved.restore(&[monitor((0, 0), 2.0)]), None);
        assert_eq!(saved.restore(&[]), None);
        assert_eq!(
            saved.restore(&[monitor((1920, 0), 1.0)]).unwrap().position,
            (2020, 80)
        );
        let mut unnamed = m;
        unnamed.identity.name = None;
        assert!(frame(&unnamed).restore(&[unnamed]).is_some());
    }

    #[test]
    fn restore_keeps_title_strip_guard_and_clamps_size_position_and_minimum() {
        let m = monitor((1920, 0), 2.0);
        for y in [-100.0, 0.0, 24.0, 774.0, 790.0] {
            assert_eq!(
                Frame { y, ..frame(&m) }.restore(std::slice::from_ref(&m)),
                None
            );
        }
        let oversized = Frame {
            x: -100.0,
            width: 1200.0,
            height: 900.0,
            ..frame(&m)
        };
        assert_eq!(
            oversized.restore(std::slice::from_ref(&m)),
            Some(Placement {
                position: (1920, 50),
                size: (1920, 1550),
                scale: 2.0,
            })
        );
        let small = Frame {
            x: 900.0,
            y: 750.0,
            width: 20.0,
            height: 20.0,
            ..frame(&m)
        };
        assert_eq!(
            small.restore(&[m]),
            Some(Placement {
                position: (3280, 1200),
                size: (560, 400),
                scale: 2.0,
            })
        );
        assert_eq!(default_size(None, None), (380.0, 520.0));
        assert_eq!(default_size(Some(1.0), Some(1.0)), (MIN_WIDTH, MIN_HEIGHT));
        assert_eq!(default_size(Some(f64::NAN), Some(-3.0)), (380.0, 520.0));
    }

    #[test]
    fn enlargement_centres_and_clamps_including_native_borders() {
        let m = monitor((1920, 0), 2.0);
        let f = Frame {
            x: 300.0,
            y: 250.0,
            width: 300.0,
            height: 200.0,
            ..frame(&m)
        };
        assert_eq!(
            f.enlarged(500.0, 400.0, (0.0, 0.0), &m),
            Some(Placement {
                position: (2320, 300),
                size: (1000, 800),
                scale: 2.0,
            })
        );
        assert_eq!(
            f.enlarged(5000.0, 4000.0, (10.0, 10.0), &m),
            Some(Placement {
                position: (1920, 50),
                size: (1900, 1530),
                scale: 2.0,
            })
        );
        assert_eq!(
            f.enlarged(1.0, 1.0, (0.0, 0.0), &m).unwrap().size,
            (600, 400)
        );
        assert_eq!(f.enlarged(f64::NAN, 400.0, (0.0, 0.0), &m), None);
    }

    #[test]
    fn placement_moves_before_resizing_and_stops_on_failure() {
        let steps = std::cell::RefCell::new(Vec::new());
        let p = Placement {
            position: (2200, 160),
            size: (1200, 1000),
            scale: 2.0,
        };
        p.apply::<()>(
            |pos| {
                steps.borrow_mut().push(("move", pos));
                Ok(())
            },
            |size| {
                steps
                    .borrow_mut()
                    .push(("size", (size.0 as i32, size.1 as i32)));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(
            *steps.borrow(),
            vec![("move", (2200, 160)), ("size", (1200, 1000))]
        );
        assert!(p
            .apply(
                |_| Err(()),
                |_| panic!("must not resize after a failed move")
            )
            .is_err());
    }

    #[test]
    fn both_restores_keep_the_origin_of_a_reachable_normal_size_frame() {
        let m = monitor((1920, 0), 2.0);
        let normal = Frame {
            x: 500.0,
            ..frame(&m)
        };
        let expected = Placement {
            position: (2920, 160),
            size: (1200, 1000),
            scale: 2.0,
        };
        assert_eq!(
            normal.restore_normal(std::slice::from_ref(&m)),
            Some(expected)
        );
        assert_eq!(normal.restore(&[m]), Some(expected));
    }

    #[test]
    fn invalid_and_transient_frames_are_not_saved() {
        let m = monitor((1920, 0), 2.0);
        for flags in 1..8 {
            assert_eq!(
                Frame::for_save(flags & 1 != 0, flags & 2 != 0, flags & 4 != 0, || {
                    panic!("a transient panel must not be sampled")
                }),
                None
            );
        }
        for bad in [f64::NAN, f64::INFINITY, 0.0, -1.0] {
            let invalid = Frame {
                width: bad,
                ..frame(&m)
            };
            assert_eq!(
                Frame::for_save(false, false, false, || Some(invalid.clone())),
                None
            );
            assert_eq!(invalid.restore(std::slice::from_ref(&m)), None);
            let mut invalid_monitor = m.clone();
            invalid_monitor.scale = bad;
            assert_eq!(
                Frame::from_physical((2200, 160), (1200, 1000), &invalid_monitor),
                None
            );
        }
    }

    #[test]
    fn monitor_relative_encoding_round_trips_independent_panel_ids() {
        let m = monitor((1920, 0), 2.0);
        let mut layout = super::super::ToolsetLayoutState::default();
        layout
            .plugin_panels
            .insert("panel.nmr.carbon".into(), frame(&m));
        let other = Frame {
            width: 400.0,
            ..frame(&m)
        };
        layout
            .plugin_panels
            .insert("panel.nmr.proton".into(), other.clone());
        let decoded: super::super::ToolsetLayoutState =
            serde_json::from_str(&serde_json::to_string(&layout).unwrap()).unwrap();
        assert_eq!(decoded.plugin_panels["panel.nmr.carbon"], frame(&m));
        assert_eq!(decoded.plugin_panels["panel.nmr.proton"], other);
    }

    fn rect(x: f64, y: f64, width: f64, height: f64) -> ScreenRect {
        ScreenRect::new(x, y, width, height)
    }

    #[test]
    fn work_area_fit_moves_a_frame_above_a_bottom_taskbar() {
        assert_eq!(
            fit_frame_in_work_area(
                rect(100.0, 900.0, 800.0, 600.0),
                rect(0.0, 0.0, 1920.0, 1032.0),
                (280.0, 200.0),
            ),
            Some(rect(100.0, 432.0, 800.0, 600.0))
        );
    }

    #[test]
    fn work_area_fit_moves_a_frame_right_of_a_left_taskbar() {
        assert_eq!(
            fit_frame_in_work_area(
                rect(0.0, 100.0, 800.0, 600.0),
                rect(48.0, 0.0, 1872.0, 1080.0),
                (280.0, 200.0),
            ),
            Some(rect(48.0, 100.0, 800.0, 600.0))
        );
    }

    #[test]
    fn work_area_fit_moves_a_frame_below_a_top_taskbar() {
        assert_eq!(
            fit_frame_in_work_area(
                rect(100.0, 0.0, 800.0, 600.0),
                rect(0.0, 48.0, 1920.0, 1032.0),
                (280.0, 200.0),
            ),
            Some(rect(100.0, 48.0, 800.0, 600.0))
        );
    }

    #[test]
    fn work_area_fit_shrinks_a_frame_larger_than_the_work_area() {
        assert_eq!(
            fit_frame_in_work_area(
                rect(-11.0, -37.0, 2000.0, 1100.0),
                rect(0.0, 0.0, 1920.0, 1032.0),
                (900.0, 640.0),
            ),
            Some(rect(0.0, 0.0, 1920.0, 1032.0))
        );
    }

    #[test]
    fn work_area_fit_pins_the_top_left_when_the_minimum_does_not_fit() {
        // The minimum height (640) is taller than the work area (613): the frame keeps its
        // minimum and starts at the work area's top, so its title bar stays on screen.
        assert_eq!(
            fit_frame_in_work_area(
                rect(-11.0, -37.0, 1462.0, 675.0),
                rect(0.0, 0.0, 1440.0, 613.0),
                (900.0, 640.0),
            ),
            Some(rect(0.0, 0.0, 1440.0, 640.0))
        );
    }

    #[test]
    fn work_area_fit_never_shrinks_a_toolbar_below_its_natural_size() {
        // Display 200%: the Main toolbar at Text 100, 125 and 150%. A fixed toolbar keeps its
        // natural width (owner decision, 1.2.3); one wider than the work area starts at its left.
        let area = rect(0.0, 0.0, 1652.0, 989.0);
        for (width, x) in [(1307.0, 200.0), (1634.0, 18.0), (1961.0, 0.0)] {
            assert_eq!(
                fit_frame_in_work_area(rect(200.0, 900.0, width, 47.0), area, (width, 47.0)),
                Some(rect(x, 900.0, width, 47.0)),
                "toolbar width {width}"
            );
        }
    }

    #[test]
    fn work_area_fit_handles_a_monitor_left_of_the_primary() {
        assert_eq!(
            fit_frame_in_work_area(
                rect(-2000.0, 500.0, 800.0, 600.0),
                rect(-1920.0, 0.0, 1920.0, 1040.0),
                (280.0, 200.0),
            ),
            Some(rect(-1920.0, 440.0, 800.0, 600.0))
        );
    }

    #[test]
    fn a_toolbar_completely_off_every_work_area_is_judged_off_screen() {
        // toolbar-offscreen-first-launch: Windows, one 1920 x 1032 work area (100%), Main came up
        // at physical (-856, 398), 800 x 62: nothing of it on the area.
        let area = rect(0.0, 0.0, 1920.0, 1032.0);
        let areas = [area];
        assert!(frame_lies_off_every_work_area(
            rect(-856.0, 398.0, 800.0, 62.0),
            &areas
        ));
        // Touching the left edge only: still nothing on it.
        assert!(frame_lies_off_every_work_area(
            rect(-800.0, 398.0, 800.0, 62.0),
            &areas
        ));
        // Past every other edge, under a top or bottom taskbar strip included.
        for frame in [
            rect(1920.0, 398.0, 800.0, 62.0),
            rect(400.0, -62.0, 800.0, 62.0),
            rect(400.0, 1040.0, 800.0, 40.0),
        ] {
            assert!(frame_lies_off_every_work_area(frame, &areas), "{frame:?}");
        }
        // On a second monitor to the left it is on screen.
        let left = rect(-1920.0, 0.0, 1920.0, 1040.0);
        assert!(!frame_lies_off_every_work_area(
            rect(-856.0, 398.0, 800.0, 62.0),
            &[area, left]
        ));
    }

    #[test]
    fn a_partly_off_screen_toolbar_is_never_judged_off_screen() {
        let area = rect(0.0, 0.0, 1920.0, 1032.0);
        let areas = [area];
        // One pixel on the area, the grip rail off its left edge, its bottom past the work area,
        // and a toolbar wider than the area dropped with its rail off-screen (the wide-palette
        // exception's case): each keeps its own rule.
        for frame in [
            rect(-799.0, 398.0, 800.0, 62.0),
            rect(-100.0, 398.0, 800.0, 62.0),
            rect(400.0, 1000.0, 800.0, 62.0),
            rect(1900.0, 398.0, 800.0, 62.0),
            rect(-300.0, 200.0, 2100.0, 62.0),
        ] {
            assert!(!frame_lies_off_every_work_area(frame, &areas), "{frame:?}");
        }
    }

    #[test]
    fn an_off_screen_judgement_needs_a_known_work_area_and_a_real_frame() {
        let off = rect(-856.0, 398.0, 800.0, 62.0);
        // No monitor information: nothing is judged, so nothing is refused.
        assert!(!frame_lies_off_every_work_area(off, &[]));
        let areas = [rect(0.0, 0.0, 1920.0, 1032.0)];
        for frame in [
            rect(f64::NAN, 398.0, 800.0, 62.0),
            rect(-856.0, 398.0, 0.0, 62.0),
            rect(-856.0, 398.0, 800.0, f64::INFINITY),
        ] {
            assert!(!frame_lies_off_every_work_area(frame, &areas), "{frame:?}");
        }
    }

    #[test]
    fn work_area_fit_refuses_non_finite_input() {
        let frame = rect(100.0, 100.0, 800.0, 600.0);
        let area = rect(0.0, 0.0, 1920.0, 1032.0);
        let min = (280.0, 200.0);
        assert_eq!(fit_frame_in_work_area(frame, area, min), Some(frame));
        assert_eq!(
            fit_frame_in_work_area(rect(f64::NAN, 100.0, 800.0, 600.0), area, min),
            None
        );
        assert_eq!(
            fit_frame_in_work_area(frame, rect(0.0, f64::NAN, 1920.0, 1032.0), min),
            None
        );
        assert_eq!(fit_frame_in_work_area(frame, area, (f64::NAN, 200.0)), None);
        assert_eq!(
            fit_frame_in_work_area(frame, area, (280.0, f64::INFINITY)),
            None
        );
        assert_eq!(fit_frame_in_work_area(frame, area, (-1.0, 200.0)), None);
        assert_eq!(
            fit_frame_in_work_area(frame, rect(0.0, 0.0, 0.0, 1032.0), min),
            None
        );
        assert_eq!(
            fit_frame_in_work_area(frame, rect(0.0, 0.0, 1920.0, -1.0), min),
            None
        );
    }

    // Windows document window insets: left, top, right, bottom of the visible frame.
    const DOCUMENT_INSETS: (f64, f64, f64, f64) = (7.0, 0.0, 2.0, 32.0);
    const DOCUMENT_DEFAULT: (f64, f64) = (1280.0, 820.0);
    const DOCUMENT_MIN: (f64, f64) = (900.0, 640.0);

    #[test]
    fn document_window_frame_centers_the_default_size_in_the_work_area() {
        assert_eq!(
            document_window_frame(
                None,
                DOCUMENT_DEFAULT,
                DOCUMENT_MIN,
                DOCUMENT_INSETS,
                rect(0.0, 0.0, 1440.0, 613.0),
            ),
            Some(rect(72.0, 0.0, 1280.0, 640.0))
        );
    }

    #[test]
    fn document_window_frame_shrinks_a_saved_frame_larger_than_the_screen() {
        assert_eq!(
            document_window_frame(
                Some(rect(-11.0, -37.0, 1448.0, 640.0)),
                DOCUMENT_DEFAULT,
                DOCUMENT_MIN,
                DOCUMENT_INSETS,
                rect(0.0, 0.0, 1440.0, 613.0),
            ),
            Some(rect(-7.0, 0.0, 1438.0, 640.0))
        );
    }

    #[test]
    fn document_window_frame_keeps_a_saved_frame_that_fits() {
        let saved = rect(100.0, 100.0, 1280.0, 820.0);
        assert_eq!(
            document_window_frame(
                Some(saved),
                DOCUMENT_DEFAULT,
                DOCUMENT_MIN,
                DOCUMENT_INSETS,
                rect(0.0, 0.0, 1920.0, 1032.0),
            ),
            Some(saved)
        );
    }

    #[test]
    fn document_window_frame_moves_below_a_top_taskbar() {
        assert_eq!(
            document_window_frame(
                Some(rect(100.0, 0.0, 1280.0, 820.0)),
                DOCUMENT_DEFAULT,
                DOCUMENT_MIN,
                DOCUMENT_INSETS,
                rect(0.0, 48.0, 1920.0, 1032.0),
            ),
            Some(rect(100.0, 48.0, 1280.0, 820.0))
        );
    }

    /// A 4K display at 200% with a 48 px taskbar: logical work area 1920 x 1032.
    fn rescale_area() -> ScreenRect {
        rect(0.0, 0.0, 1920.0, 1032.0)
    }

    /// The Text toolbar after Text 125% -> 150% at display 200% (physical client sizes).
    fn rescaled_text_toolbar(position: (i32, i32)) -> Placement {
        Placement {
            position,
            size: (1282, 268),
            scale: 2.0,
        }
    }

    #[test]
    fn a_toolbar_that_grows_past_the_bottom_after_a_rescale_moves_up_into_the_work_area() {
        // Before: 1069 x 224 at y 1800 ends at physical 2024, inside the 2064 work area. After:
        // 268 high ends at 2068, past it. It moves up just enough, and keeps its x.
        let placement = rescaled_text_toolbar((400, 1800));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1800),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                None
            ),
            Some((400, 2064 - 268))
        );
        // Past the right edge too: it moves left just enough as well.
        let placement = rescaled_text_toolbar((3840 - 1100, 1800));
        assert_eq!(
            toolset_position_after_rescale(
                (3840 - 1100, 1800),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                None
            ),
            Some((3840 - 1282, 2064 - 268))
        );
        // Taller than the work area: it starts at the top so its grip rail stays on screen.
        let placement = Placement {
            size: (1282, 2400),
            ..rescaled_text_toolbar((400, 100))
        };
        assert_eq!(
            toolset_position_after_rescale(
                (400, 100),
                InsideRule::Rescaled((1069, 1800)),
                &placement,
                rescale_area(),
                None
            ),
            Some((400, 0))
        );
    }

    #[test]
    fn a_rescale_move_keeps_the_title_strip_out_from_under_the_main_toolbar() {
        // Moving up just enough (y 898 logical) would put the grip rail and close control under a
        // Main toolbar at y 880-920. There is no room below it, so the toolbar goes above it.
        let placement = rescaled_text_toolbar((400, 1800));
        let main = rect(300.0, 880.0, 1000.0, 40.0);
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1800),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                Some(main)
            ),
            Some((400, (880 - 134) * 2))
        );
        // A Main toolbar clear of the moved title strip changes nothing.
        let main = rect(300.0, 0.0, 1000.0, 40.0);
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1800),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                Some(main)
            ),
            Some((400, 2064 - 268))
        );
    }

    #[test]
    fn a_toolbar_the_user_left_partly_off_screen_keeps_its_place_after_a_rescale() {
        // Before: 224 high at y 1900 already ended at 2124, past the 2064 work area.
        let placement = rescaled_text_toolbar((400, 1900));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1900),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                None
            ),
            None
        );
        // Partly off the left edge.
        let placement = rescaled_text_toolbar((-200, 1800));
        assert_eq!(
            toolset_position_after_rescale(
                (-200, 1800),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                None
            ),
            None
        );
        // A grown toolbar that still fits stays where it is.
        let placement = rescaled_text_toolbar((400, 400));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 400),
                InsideRule::Rescaled((1069, 224)),
                &placement,
                rescale_area(),
                None
            ),
            None
        );
    }

    #[test]
    fn an_opening_toolbar_moves_fully_inside_even_where_the_user_left_it_partly_off_screen() {
        // Owner rule (1.2.5): a toolbar opens fully on screen. The user's spot ran past the bottom
        // (and the rescale rule would keep it there); opening moves it up just enough.
        let placement = rescaled_text_toolbar((400, 1900));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1900),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                None
            ),
            Some((400, 2064 - 268))
        );
        // Past the right edge: left just enough; past the left edge: right just enough.
        let placement = rescaled_text_toolbar((3840 - 1100, 400));
        assert_eq!(
            toolset_position_after_rescale(
                (3840 - 1100, 400),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                None
            ),
            Some((3840 - 1282, 400))
        );
        let placement = rescaled_text_toolbar((-200, 400));
        assert_eq!(
            toolset_position_after_rescale(
                (-200, 400),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                None
            ),
            Some((0, 400))
        );
        // One that fits stays where it is.
        let placement = rescaled_text_toolbar((400, 400));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 400),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                None
            ),
            None
        );
        // Wider than the work area: it starts at the left edge, so its grip rail is on screen.
        let placement = Placement {
            size: (4200, 268),
            ..rescaled_text_toolbar((400, 400))
        };
        assert_eq!(
            toolset_position_after_rescale(
                (400, 400),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                None
            ),
            Some((0, 400))
        );
        // And it keeps its title strip out from under the Main toolbar.
        let placement = rescaled_text_toolbar((400, 1900));
        assert_eq!(
            toolset_position_after_rescale(
                (400, 1900),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                Some(rect(300.0, 880.0, 1000.0, 40.0))
            ),
            Some((400, (880 - 134) * 2))
        );
    }

    #[test]
    fn an_opening_toolbar_under_main_prefers_a_whole_frame_with_its_grip_above_main() {
        // 641 x 900 at (200, 140) on a 1920 x 1032 work area, Main at y 125-200 (scale 1). Below
        // Main (y 200) it would run 68 points past the work area; y 103 holds it whole, with its
        // 22-point grip rail ending at Main's top.
        let placement = Placement {
            position: (200, 140),
            size: (641, 900),
            scale: 1.0,
        };
        let main = rect(0.0, 125.0, 1920.0, 75.0);
        assert_eq!(
            toolset_position_after_rescale(
                (200, 140),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                Some(main)
            ),
            Some((200, 103))
        );
        // The rescale rule takes the same spot.
        assert_eq!(
            toolset_position_after_rescale(
                (200, 140),
                InsideRule::Rescaled((641, 800)),
                &placement,
                rescale_area(),
                Some(main)
            ),
            Some((200, 103))
        );
        // No room above a higher Main for the grip rail with the whole frame inside: the
        // reachable-grip fallback below Main stays.
        let tall = Placement {
            size: (641, 1000),
            ..placement
        };
        assert_eq!(
            toolset_position_after_rescale(
                (200, 140),
                InsideRule::Opening,
                &tall,
                rescale_area(),
                Some(rect(0.0, 20.0, 1920.0, 75.0))
            ),
            Some((200, 95))
        );
        // A Main toolbar clear of the moved title strip changes nothing.
        assert_eq!(
            toolset_position_after_rescale(
                (200, 140),
                InsideRule::Opening,
                &placement,
                rescale_area(),
                Some(rect(0.0, 0.0, 1920.0, 40.0))
            ),
            Some((200, 132))
        );
    }

    #[test]
    fn the_title_above_toolbar_position_is_the_nearest_whole_fit() {
        let area = rect(0.0, 0.0, 1920.0, 1032.0);
        let main = rect(0.0, 125.0, 1920.0, 75.0);
        let place = |x: f64, y: f64, height: f64, toolbar: ScreenRect| {
            position_with_title_above_toolbar(
                ToolsetWindowPosition { x, y },
                (641.0, height),
                area,
                toolbar,
                22.0,
            )
            .map(|position| (position.x, position.y))
        };
        // Already above: kept.
        assert_eq!(place(200.0, 50.0, 900.0, main), Some((200.0, 50.0)));
        // Lowest whole fit capped by the work area's bottom.
        assert_eq!(place(200.0, 140.0, 950.0, main), Some((200.0, 82.0)));
        // No whole fit (beyond the rounding tolerance), or a frame past the work area's side: none.
        assert_eq!(place(200.0, 140.0, 1034.0, main), None);
        assert_eq!(place(1500.0, 140.0, 900.0, main), None);
        // Main at the work area's top: no room above it for the grip rail.
        assert_eq!(
            place(200.0, 140.0, 900.0, rect(0.0, 10.0, 1920.0, 75.0)),
            None
        );
    }

    #[test]
    fn the_title_above_toolbar_position_allows_rounding_on_a_frame_the_fit_moved_left() {
        // A toolbar the fit pinned to the right edge at a fractional scale: its logical frame,
        // from rounded physical pixels, ends a fraction of a point past the work area.
        let area = rect(0.0, 0.0, 1920.0, 1032.0);
        let main = rect(0.0, 125.0, 1920.0, 75.0);
        let place = |x: f64, width: f64, height: f64| {
            position_with_title_above_toolbar(
                ToolsetWindowPosition { x, y: 140.0 },
                (width, height),
                area,
                main,
                22.0,
            )
            .map(|position| (position.x, position.y))
        };
        assert_eq!(place(1279.0, 641.5, 900.0), Some((1279.0, 103.0)));
        // Half a point taller than the work area still counts as whole, at its top.
        assert_eq!(place(200.0, 641.0, 1032.5), Some((200.0, -0.5)));
        // A whole point past the edge is still too far.
        assert_eq!(place(1279.0, 642.5, 900.0), None);
    }

    #[test]
    fn a_fit_without_a_rescale_keeps_a_grown_toolbar_whose_grip_rail_is_on_screen() {
        // Today's rule, unchanged for every other fit (and on macOS, which never reports a rescale):
        // the same grown toolbar stays at its origin while its grip rail can be grabbed.
        let fit = toolset_content_placement(
            (400, 1800),
            (427.0, 89.0),
            2.0,
            rescale_area(),
            Some(tauri::PhysicalSize::new(1282, 268)),
            VisibleFrameEdges::NONE,
        );
        assert_eq!(fit, rescaled_text_toolbar((400, 1800)));
    }

    /// windows-main-refit-not-clamped-horizontally: a 3304 x 2414 screen at 200% with its work
    /// area to y 2318 (logical 1652 x 1159), and the Main toolbar after Text 100% -> 125%.
    fn main_refit_area() -> ScreenRect {
        rect(0.0, 0.0, 1652.0, 1159.0)
    }

    /// Where a refit under `rule` puts a toolbar at `position` grown to `size` (physical, at 200%)
    /// on the screen of [`main_refit_area`], as the content fit does: the work-area clamp
    /// ([`toolset_content_placement`]), then [`fixed_position_after_refit`] on top of it.
    fn refit_main(
        position: (i32, i32),
        rule: InsideRule,
        size: (u32, u32),
        palette: RefitPalette,
    ) -> (i32, i32) {
        let area = main_refit_area();
        let placement = toolset_content_placement(
            position,
            (f64::from(size.0) / 2.0, f64::from(size.1) / 2.0),
            2.0,
            area,
            Some(tauri::PhysicalSize::new(size.0, size.1)),
            palette.visible_edges(),
        );
        assert_eq!(placement.size, size);
        fixed_position_after_refit(position, rule, &placement, area, None, palette)
            .unwrap_or(placement.position)
    }

    /// Where the work-area clamp alone puts a toolbar at `position` with `size` on that screen.
    fn clamped_main(position: (i32, i32), size: (u32, u32)) -> (i32, i32) {
        toolset_content_placement(
            position,
            (f64::from(size.0) / 2.0, f64::from(size.1) / 2.0),
            2.0,
            main_refit_area(),
            Some(tauri::PhysicalSize::new(size.0, size.1)),
            VisibleFrameEdges::NONE,
        )
        .position
    }

    const MAIN_GROWN: (u32, u32) = (3269, 154);
    const MAIN_BEFORE: InsideRule = InsideRule::Rescaled((2616, 124));
    /// The Main toolbar with no frame outside its client area (macOS, Linux): its outer origin and
    /// client width are its visible frame.
    const MAIN: RefitPalette = RefitPalette::Main(VisibleFrameEdges::NONE);

    #[test]
    fn a_refit_main_toolbar_our_growth_pushed_out_moves_to_end_exactly_inside() {
        // As seen: 2616 x 124 -> 3269 x 154 at x 50, ending at 3319.
        assert_eq!(
            refit_main((50, 40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            (35, 40)
        );
        // No overshoot: at x 36 it would end at 3305, one pixel past the 3304 px work area.
        assert_eq!(
            refit_main((36, 40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            (35, 40)
        );
        // Inside before give or take rounding (half a point past the left edge): it ends at 0.
        assert_eq!(refit_main((-1, 40), MAIN_BEFORE, MAIN_GROWN, MAIN), (0, 40));
        // The keep-inside rule alone skips a toolbar whose frame before the rescale was outside the
        // work area vertically (its top 20 points above it). Main still moves sideways, from the
        // work-area clamp's result, so the clamp's vertical correction stays.
        let main = Placement {
            position: (50, -40),
            size: MAIN_GROWN,
            scale: 2.0,
        };
        assert_eq!(
            toolset_position_after_rescale((50, -40), MAIN_BEFORE, &main, main_refit_area(), None),
            None
        );
        let clamped = clamped_main((50, -40), MAIN_GROWN);
        let moved = refit_main((50, -40), MAIN_BEFORE, MAIN_GROWN, MAIN);
        assert_eq!(moved, (35, clamped.1));
        // Mostly below the work area: the clamp brings it inside, and the sideways step keeps
        // that (round 1 gave (35, 2300), below the work area).
        assert_eq!(clamped_main((50, 2300), MAIN_GROWN), (35, 2164));
        assert_eq!(
            refit_main((50, 2300), MAIN_BEFORE, MAIN_GROWN, MAIN),
            (35, 2164)
        );
        // Every other toolbar keeps the rule and the clamp as they were.
        assert_eq!(
            refit_main(
                (50, -40),
                MAIN_BEFORE,
                MAIN_GROWN,
                RefitPalette::Other(VisibleFrameEdges::NONE)
            ),
            clamped
        );
        assert_eq!(
            refit_main(
                (50, 2300),
                MAIN_BEFORE,
                MAIN_GROWN,
                RefitPalette::Other(VisibleFrameEdges::NONE)
            ),
            (35, 2164)
        );
    }

    /// The Windows hands-on of 12-13 (PR #696 at c622dc29, same screen): the Main toolbar's outer
    /// origin sits 11 px left of its visible frame (the invisible resize border), and the visible
    /// frame is 4 px wider than its client area. Text 100% -> 125%: client 2612 x 120 -> 3265 x 150
    /// (visible 2616 x 124 -> 3269 x 154).
    const WINDOWS_MAIN_EDGES: VisibleFrameEdges = VisibleFrameEdges {
        left: 11,
        top: 0,
        right: 4,
        bottom: 4,
    };
    const WINDOWS_MAIN: RefitPalette = RefitPalette::Main(WINDOWS_MAIN_EDGES);
    const WINDOWS_MAIN_BEFORE: InsideRule = InsideRule::Rescaled((2612, 120));
    const WINDOWS_MAIN_GROWN: (u32, u32) = (3265, 150);

    #[test]
    fn a_refit_windows_main_toolbar_is_judged_by_its_visible_frame_not_its_outer_origin() {
        // Visible x 50 is outer x 39; grown, its visible frame ran 50..3319, 15 px past 3304.
        assert_eq!(WINDOWS_MAIN_EDGES.span(39, 2612), (50, 2666));
        assert_eq!(WINDOWS_MAIN_EDGES.span(39, 3265), (50, 3319));
        // Round 2 compared the outer origin with the client width, 39 + 3265 = 3304, and kept it.
        assert_eq!(
            refit_main((39, 1828), WINDOWS_MAIN_BEFORE, WINDOWS_MAIN_GROWN, MAIN),
            (39, 1828)
        );
        // Judged by its visible frame, it ends exactly inside: outer 24, visible 35..3304.
        let moved = refit_main(
            (39, 1828),
            WINDOWS_MAIN_BEFORE,
            WINDOWS_MAIN_GROWN,
            WINDOWS_MAIN,
        );
        assert_eq!(moved, (24, 1828));
        assert_eq!(
            WINDOWS_MAIN_EDGES.span(moved.0, WINDOWS_MAIN_GROWN.0),
            (35, 3304)
        );
        // From its default spot (visible 187, outer 176) round 2 stopped at outer 3304 - 3265 =
        // 39, visible 50..3319, as seen; it now ends at outer 24 too.
        assert_eq!(
            refit_main((176, 1828), WINDOWS_MAIN_BEFORE, WINDOWS_MAIN_GROWN, MAIN),
            (39, 1828)
        );
        assert_eq!(
            refit_main(
                (176, 1828),
                WINDOWS_MAIN_BEFORE,
                WINDOWS_MAIN_GROWN,
                WINDOWS_MAIN
            ),
            (24, 1828)
        );
        // Already inside by its visible frame (35..3304): it stays.
        assert_eq!(
            refit_main(
                (24, 1828),
                WINDOWS_MAIN_BEFORE,
                WINDOWS_MAIN_GROWN,
                WINDOWS_MAIN
            ),
            (24, 1828)
        );
        // A visible frame exactly the work area's width ends at visible 0, outer -11.
        assert_eq!(
            refit_main((39, 1828), WINDOWS_MAIN_BEFORE, (3300, 150), WINDOWS_MAIN),
            (-11, 1828)
        );
        // One pixel wider than the work area by its visible frame (3301 + 4), though its client
        // width alone would fit. Inside before on both axes, the rule alone pins its visible frame
        // to the left edge, as for any toolbar wider than the work area.
        assert_eq!(
            refit_main((39, 1828), WINDOWS_MAIN_BEFORE, (3301, 150), WINDOWS_MAIN),
            (-11, 1828)
        );
        // Its bottom past the work area before it grew (2204 + 120 > 2318), so the rule leaves it,
        // and its grip rail on screen, so the clamp does: Main's step never moves it sideways.
        // Judged by its client width (round 2) it moved to outer 3.
        assert_eq!(
            refit_main((39, 2204), WINDOWS_MAIN_BEFORE, (3301, 150), WINDOWS_MAIN),
            (39, 2204)
        );
        assert_eq!(
            refit_main((39, 2204), WINDOWS_MAIN_BEFORE, (3301, 150), MAIN),
            (3, 2204)
        );
    }

    #[test]
    fn a_windows_main_toolbar_parked_past_an_edge_is_judged_by_its_visible_frame() {
        // Outer 690 with a 2612 px client area: outer origin plus client width ends at 3302, inside,
        // but the visible frame ran 701..3317, 13 px past the edge, before Text grew it. The user
        // left it past the edge, so it stays (owner ruling).
        assert_eq!(WINDOWS_MAIN_EDGES.span(690, 2612), (701, 3317));
        assert_eq!(
            refit_main(
                (690, 1828),
                WINDOWS_MAIN_BEFORE,
                WINDOWS_MAIN_GROWN,
                WINDOWS_MAIN
            ),
            (690, 1828)
        );
        // Round 2's frame space read it as inside before and moved it.
        assert_eq!(
            refit_main((690, 1828), WINDOWS_MAIN_BEFORE, WINDOWS_MAIN_GROWN, MAIN),
            (39, 1828)
        );
    }

    #[test]
    fn a_refit_main_toolbar_the_user_left_past_an_edge_stays_where_they_put_it() {
        // Parked at x 900: at 2616 px its right part already ran past the 3304 px edge before
        // Text grew it. Their placement wins.
        assert_eq!(
            refit_main((900, 40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            (900, 40)
        );
        // Parked past the left edge: the work-area clamp's call (its grip rail is off screen), with
        // no sideways step of its own.
        assert_eq!(
            refit_main((-30, 40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            clamped_main((-30, 40), MAIN_GROWN)
        );
        // Straddling two monitors: its monitor's work area ends at 3304, the next monitor starts
        // there, and Main at x 2000 runs onto it.
        assert_eq!(
            refit_main((2000, 40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            (2000, 40)
        );
        // A fit that reads the grown size as the size before cannot tell that our growth pushed
        // it out, so it stays.
        assert_eq!(
            refit_main((50, 40), InsideRule::Rescaled(MAIN_GROWN), MAIN_GROWN, MAIN),
            (50, 40)
        );
    }

    #[test]
    fn a_refit_main_toolbar_wider_than_the_screen_is_never_moved_sideways() {
        // Ledger windows-main-toolbar-wider-than-screen (1.3): 3400 px on a 3304 px screen.
        let wide = (3400, 154);
        let before = InsideRule::Rescaled((2720, 124));
        for position in [(50, 40), (50, -40), (-30, 40)] {
            let placement = toolset_content_placement(
                position,
                (1700.0, 77.0),
                2.0,
                main_refit_area(),
                Some(tauri::PhysicalSize::new(wide.0, wide.1)),
                VisibleFrameEdges::NONE,
            );
            let today = toolset_position_after_rescale(
                position,
                before,
                &placement,
                main_refit_area(),
                None,
            )
            .unwrap_or(placement.position);
            assert_eq!(
                refit_main(position, before, wide, MAIN),
                today,
                "{position:?}"
            );
        }
        // The rule alone pins one that was inside before to the left edge.
        assert_eq!(refit_main((50, 40), before, wide, MAIN), (0, 40));
        // One pixel wider than the work area, its bottom 5 points past the work area before it grew
        // (so the rule leaves it) and its grip rail on screen (so the clamp does): no sideways
        // move, though a one-point tolerance would have let one through.
        assert_eq!(clamped_main((50, 2204), (3305, 154)), (50, 2204));
        assert_eq!(
            refit_main((50, 2204), before, (3305, 154), MAIN),
            (50, 2204)
        );
    }

    #[test]
    fn a_refit_main_toolbar_already_inside_the_screen_stays_put() {
        for (position, size) in [
            ((50, 40), (3200, 154)),
            ((35, 40), (3269, 154)),
            ((0, 40), (3304, 154)),
        ] {
            assert_eq!(
                refit_main(position, MAIN_BEFORE, size, MAIN),
                position,
                "{position:?} {size:?}"
            );
        }
        // Off the top but inside horizontally: the clamp's call, unchanged.
        assert_eq!(
            refit_main((35, -40), MAIN_BEFORE, MAIN_GROWN, MAIN),
            clamped_main((35, -40), MAIN_GROWN)
        );
        // An unusable size from before is not a rescale.
        assert_eq!(
            refit_main((50, -40), InsideRule::Rescaled((0, 124)), MAIN_GROWN, MAIN),
            clamped_main((50, -40), MAIN_GROWN)
        );
        // Opening: the opening rule's own move, with no sideways step on top.
        let placement = toolset_content_placement(
            (50, 40),
            (1634.5, 77.0),
            2.0,
            main_refit_area(),
            Some(tauri::PhysicalSize::new(MAIN_GROWN.0, MAIN_GROWN.1)),
            VisibleFrameEdges::NONE,
        );
        assert_eq!(
            fixed_position_after_refit(
                (50, 40),
                InsideRule::Opening,
                &placement,
                main_refit_area(),
                None,
                MAIN
            ),
            toolset_position_after_rescale(
                (50, 40),
                InsideRule::Opening,
                &placement,
                main_refit_area(),
                None
            )
        );
    }

    /// Round 3's edges (8e5746cb): Main's horizontal edges only, its vertical rule judging the
    /// outer origin with the client height.
    const ROUND3_MAIN_EDGES: VisibleFrameEdges = VisibleFrameEdges {
        left: 11,
        right: 4,
        ..VisibleFrameEdges::NONE
    };

    #[test]
    fn a_refit_windows_main_toolbar_ends_inside_the_work_area_bottom_by_its_visible_frame() {
        // windows-toolbar-clamp-outer-vs-visible-frame, Windows hands-on at 8e5746cb (3304 x 2414
        // at 200%, work area (0, 0)-(3304, 2318)): Main at visible (50, 2187)-(2666, 2311) at Text
        // 100%, outer (39, 2187) with a 2612 x 120 client area.
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect((39, 2187), (2612, 120)),
            (50, 2187, 2666, 2311)
        );
        // Text 125%: round 3 moved it to outer (24, 2168), 2168 + 150 = 2318 by its client height,
        // and its visible frame ran to 2322, 4 px past the bottom (the content-fit-rule line's
        // position=(24, 2168)).
        let round3 = refit_main(
            (39, 2187),
            WINDOWS_MAIN_BEFORE,
            WINDOWS_MAIN_GROWN,
            RefitPalette::Main(ROUND3_MAIN_EDGES),
        );
        assert_eq!(round3, (24, 2168));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(round3, WINDOWS_MAIN_GROWN),
            (35, 2168, 3304, 2322)
        );
        // Judged by its visible frame on both axes, it ends exactly inside: visible bottom 2318.
        let moved = refit_main(
            (39, 2187),
            WINDOWS_MAIN_BEFORE,
            WINDOWS_MAIN_GROWN,
            WINDOWS_MAIN,
        );
        assert_eq!(moved, (24, 2164));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(moved, WINDOWS_MAIN_GROWN),
            (35, 2164, 3304, 2318)
        );
        // Already inside by its visible frame: it stays.
        assert_eq!(
            refit_main(
                (24, 2164),
                WINDOWS_MAIN_BEFORE,
                WINDOWS_MAIN_GROWN,
                WINDOWS_MAIN
            ),
            (24, 2164)
        );
        // Its visible bottom already 10 px past the work area before it grew (2204 + 124 = 2328):
        // the user left it there, so it keeps its height (owner ruling), as round 3 did; only
        // Main's sideways step brings its right edge inside (visible 35..3304).
        assert_eq!(
            refit_main(
                (39, 2204),
                WINDOWS_MAIN_BEFORE,
                WINDOWS_MAIN_GROWN,
                WINDOWS_MAIN
            ),
            (24, 2204)
        );
    }

    /// Another toolbar on the same Windows screen (the Text toolbar, Text 100% -> 125%: client
    /// 1069 x 224 -> 1282 x 268), whose window has the same frame as Main's.
    const WINDOWS_TEXT: RefitPalette = RefitPalette::Other(WINDOWS_MAIN_EDGES);
    const TEXT_BEFORE: InsideRule = InsideRule::Rescaled((1069, 224));
    const TEXT_GROWN: (u32, u32) = (1282, 268);

    #[test]
    fn a_refit_windows_toolbar_other_than_main_is_judged_by_its_visible_frame() {
        // Outer (2100, 2060), visible (2111, 2060)-(3184, 2288): inside before it grew. Judged by
        // the outer origin with the client size, the rule moved it to outer (2022, 2050): outer
        // plus client ends at 3304 x 2318, but its visible frame ran 15 px past the right edge and
        // 4 px past the bottom.
        let outer = refit_main(
            (2100, 2060),
            TEXT_BEFORE,
            TEXT_GROWN,
            RefitPalette::Other(VisibleFrameEdges::NONE),
        );
        assert_eq!(outer, (2022, 2050));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(outer, TEXT_GROWN),
            (2033, 2050, 3319, 2322)
        );
        // By its visible frame it ends exactly inside the work area.
        let moved = refit_main((2100, 2060), TEXT_BEFORE, TEXT_GROWN, WINDOWS_TEXT);
        assert_eq!(moved, (2007, 2046));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(moved, TEXT_GROWN),
            (2018, 2046, 3304, 2318)
        );
        // Ruling kept: parked at outer 2230, its visible frame already ran to 3314, 10 px past the
        // edge, before it grew (outer plus client, 3299, read as inside and moved it). It stays.
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect((2230, 1828), (1069, 224)),
            (2241, 1828, 3314, 2056)
        );
        assert_eq!(
            refit_main((2230, 1828), TEXT_BEFORE, TEXT_GROWN, WINDOWS_TEXT),
            (2230, 1828)
        );
        assert_eq!(
            refit_main(
                (2230, 1828),
                TEXT_BEFORE,
                TEXT_GROWN,
                RefitPalette::Other(VisibleFrameEdges::NONE)
            ),
            (2022, 1828)
        );
        // Opening: moved inside by its visible frame too.
        let placement = toolset_content_placement(
            (2100, 2060),
            (641.0, 134.0),
            2.0,
            main_refit_area(),
            Some(tauri::PhysicalSize::new(TEXT_GROWN.0, TEXT_GROWN.1)),
            WINDOWS_MAIN_EDGES,
        );
        assert_eq!(
            fixed_position_after_refit(
                placement.position,
                InsideRule::Opening,
                &placement,
                main_refit_area(),
                None,
                WINDOWS_TEXT
            ),
            Some((2007, 2046))
        );
    }

    #[test]
    fn a_refit_toolbar_a_pixel_past_the_work_area_moves_exactly_inside() {
        // Main at outer (24, 2166), visible (35, 2166)-(2651, 2290) at Text 100%; at Text 125% its
        // 154 px visible frame ends at 2320, 2 px (one point at 200%) past the work area's bottom
        // (2318). The rule's logical-point tolerance read that as inside and kept it; it now ends
        // at visible bottom 2318.
        let moved = refit_main(
            (24, 2166),
            WINDOWS_MAIN_BEFORE,
            WINDOWS_MAIN_GROWN,
            WINDOWS_MAIN,
        );
        assert_eq!(moved, (24, 2164));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(moved, WINDOWS_MAIN_GROWN),
            (35, 2164, 3304, 2318)
        );
        // The same toolbar when it opens.
        let placement = toolset_content_placement(
            (24, 2166),
            (1632.5, 75.0),
            2.0,
            main_refit_area(),
            Some(tauri::PhysicalSize::new(
                WINDOWS_MAIN_GROWN.0,
                WINDOWS_MAIN_GROWN.1,
            )),
            WINDOWS_MAIN_EDGES,
        );
        assert_eq!(placement.position, (24, 2166));
        assert_eq!(
            fixed_position_after_refit(
                placement.position,
                InsideRule::Opening,
                &placement,
                main_refit_area(),
                None,
                WINDOWS_MAIN
            ),
            Some((24, 2164))
        );
        // Another toolbar 2 px past both the right edge and the bottom (visible to 3306 x 2320).
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect((2009, 2048), TEXT_GROWN),
            (2020, 2048, 3306, 2320)
        );
        let moved = refit_main((2009, 2048), TEXT_BEFORE, TEXT_GROWN, WINDOWS_TEXT);
        assert_eq!(moved, (2007, 2046));
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect(moved, TEXT_GROWN),
            (2018, 2046, 3304, 2318)
        );
        // Exactly inside already: it stays.
        assert_eq!(
            refit_main((2007, 2046), TEXT_BEFORE, TEXT_GROWN, WINDOWS_TEXT),
            (2007, 2046)
        );
    }

    #[test]
    fn a_placement_is_made_exact_in_physical_pixels() {
        let area = main_refit_area();
        assert!(frame_inside_physical_area((0, 2164), (100, 154), area, 2.0));
        assert!(!frame_inside_physical_area(
            (0, 2165),
            (100, 154),
            area,
            2.0
        ));
        assert!(!frame_inside_physical_area((-1, 0), (100, 154), area, 2.0));
        // Rounding remainders up to a logical point are moved onto the edges, on either side.
        assert_eq!(
            position_exactly_inside((3206, 2166), (100, 154), area, 2.0),
            (3204, 2164)
        );
        assert_eq!(
            position_exactly_inside((-2, -1), (100, 154), area, 2.0),
            (0, 0)
        );
        // Further past on purpose, or larger than the work area: kept.
        assert_eq!(
            position_exactly_inside((10, 2200), (100, 154), area, 2.0),
            (10, 2200)
        );
        assert_eq!(
            position_exactly_inside((0, 10), (3305, 154), area, 2.0),
            (0, 10)
        );
    }

    #[test]
    fn the_toolbar_clearance_judges_the_spot_below_main_to_the_pixel() {
        // Main at y 300-375 (points, 200%) on a work area to 1159: a 785-point palette below Main
        // ends at 1160, one point (2 px) past the bottom, which the tolerance accepted. Its grip
        // rail fits above Main with the whole frame inside, so it goes there.
        let area = main_refit_area();
        let main = rect(0.0, 300.0, 1652.0, 75.0);
        let place = |height: f64| {
            let position = fixed_position_clear_of_toolbar(
                ToolsetWindowPosition { x: 100.0, y: 360.0 },
                (300.0, height),
                area,
                main,
                2.0,
            );
            (position.x, position.y)
        };
        assert_eq!(place(785.0), (100.0, 278.0));
        // A frame that ends exactly at the bottom below Main stays below it.
        assert_eq!(place(784.0), (100.0, 375.0));
    }

    #[test]
    fn a_refit_windows_toolbar_wider_than_the_work_area_keeps_todays_placement() {
        // A toolbar other than Main 3400 px wide on the 3304 px work area: the rule pins its outer
        // origin to the left edge, as it did, whatever its visible frame.
        let wide = (3400, 150);
        let before = InsideRule::Rescaled((2720, 120));
        for position in [(50, 40), (50, -40), (-30, 40), (39, 2204)] {
            assert_eq!(
                refit_main(
                    position,
                    before,
                    wide,
                    RefitPalette::Other(WINDOWS_MAIN_EDGES)
                ),
                refit_main(
                    position,
                    before,
                    wide,
                    RefitPalette::Other(VisibleFrameEdges::NONE)
                ),
                "{position:?}"
            );
        }
        assert_eq!(
            refit_main(
                (50, 40),
                before,
                wide,
                RefitPalette::Other(WINDOWS_MAIN_EDGES)
            ),
            (0, 40)
        );
        // And the work-area clamp, its grip rail off the top: outer origin at the left edge.
        let clamp = |edges| {
            toolset_content_placement(
                (50, -40),
                (1700.0, 75.0),
                2.0,
                main_refit_area(),
                Some(tauri::PhysicalSize::new(wide.0, wide.1)),
                edges,
            )
            .position
        };
        assert_eq!(clamp(WINDOWS_MAIN_EDGES), (0, 0));
        assert_eq!(clamp(VisibleFrameEdges::NONE), (0, 0));
    }

    #[test]
    fn the_windows_work_area_clamp_judges_the_visible_frame() {
        let clamp = |position, size: (u32, u32), edges| {
            toolset_content_placement(
                position,
                (f64::from(size.0) / 2.0, f64::from(size.1) / 2.0),
                2.0,
                main_refit_area(),
                Some(tauri::PhysicalSize::new(size.0, size.1)),
                edges,
            )
            .position
        };
        // A Main toolbar whose visible frame is exactly the work area's width (client 3300 + 4),
        // pinned at outer -11, visible 0..3304. Judged by its outer origin its grip rail read as off
        // screen and it moved to outer 0, visible 11..3315, 11 px past the right edge.
        assert_eq!(
            clamp((-11, 1828), (3300, 150), VisibleFrameEdges::NONE),
            (0, 1828)
        );
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect((0, 1828), (3300, 150)),
            (11, 1828, 3315, 1982)
        );
        // Its grip rail is visible from x 0: it stays.
        assert_eq!(
            clamp((-11, 1828), (3300, 150), WINDOWS_MAIN_EDGES),
            (-11, 1828)
        );
        // And a later rescale fit at that size leaves it there.
        assert_eq!(
            refit_main(
                (-11, 1828),
                InsideRule::Rescaled((3300, 150)),
                (3300, 150),
                WINDOWS_MAIN
            ),
            (-11, 1828)
        );
        // A toolbar the clamp moves (its grip rail above the work area): by the outer origin it
        // ended at outer 3304 - 1282 = 2022, visible to 3319; by the visible frame at 2007, visible
        // to 3304.
        assert_eq!(
            clamp((2100, -40), TEXT_GROWN, VisibleFrameEdges::NONE),
            (2022, 0)
        );
        assert_eq!(
            clamp((2100, -40), TEXT_GROWN, WINDOWS_MAIN_EDGES),
            (2007, 0)
        );
        assert_eq!(
            WINDOWS_MAIN_EDGES.rect((2007, 0), TEXT_GROWN),
            (2018, 0, 3304, 272)
        );
        // Below the work area: by the visible frame it ends at the bottom, 2318.
        assert_eq!(
            clamp((400, 2400), TEXT_GROWN, WINDOWS_MAIN_EDGES),
            (400, 2046)
        );
        assert_eq!(
            clamp((400, 2400), TEXT_GROWN, VisibleFrameEdges::NONE),
            (400, 2050)
        );
        // A palette the user parked with its grip rail on screen keeps its place, past the edge.
        assert_eq!(
            clamp((3000, 1828), TEXT_GROWN, WINDOWS_MAIN_EDGES),
            (3000, 1828)
        );
    }

    #[test]
    fn visible_frame_edges_without_a_frame_are_the_outer_origin_and_client_size() {
        // macOS and Linux: nothing shifts, and the logs say the outer frame was judged.
        let none = VisibleFrameEdges::NONE;
        assert_eq!(none.rect((39, 2187), (2612, 120)), (39, 2187, 2651, 2307));
        assert_eq!(none.judged(), "outer");
        assert_eq!(WINDOWS_MAIN_EDGES.judged(), "visible");
        assert_eq!(none.logical(2.0), LogicalFrameEdges::NONE);
        assert_eq!(WINDOWS_MAIN_EDGES.logical(0.0), LogicalFrameEdges::NONE);
        assert_eq!(WINDOWS_MAIN_EDGES.visible_position((-11, 1828)), (0, 1828));
    }
}
