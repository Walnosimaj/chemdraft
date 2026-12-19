//! The page zoom of resizable palettes (Drawn Structure Settings, Molecular Inspector) on Linux at
//! a fractional scale, and the units their sizes are saved in (linux-structure-settings-narrow-at-150).
//!
//! KDE on XWayland at 150%: GTK's (and tao's) window scale is the whole number 1 while WebKitGTK
//! draws each CSS px 1.5 physical px wide (paletteDrawRatio.ts), so a palette window sized in
//! logical px shows only two thirds of the CSS width it was given. A resizable palette's default
//! size (the registry's, from TypeScript) is CSS px, and so is every size saved by this build
//! (marked [`CSS_SIZE_UNIT`]); both are converted to the window's logical size with the page zoom.
//! The zoom is 1 on macOS, Windows and Linux at whole GTK scales, where nothing changes.
//!
//! Rust reads no fractional scale on Linux (palette_scale_log), so the zoom is learned from what a
//! fixed palette's page measured ([`palette_page_zoom_from_content_fit`]) and remembered for the
//! next launch with the font DPI it was measured at ([`PersistedPageZoom`]), so a resizable palette
//! built before the first content fit opens at its size rather than growing once at startup.
//!
//! The pure part (no Tauri) comes first; the glue that reads and resizes windows follows it.

use std::collections::HashMap;
use std::ops::RangeInclusive;
use std::sync::{LazyLock, Mutex};

use tauri::{Manager, Runtime};

use super::ContentFitPlatform;

/// The shortest longer side, in CSS px, a content fit may learn the page zoom from
/// ([`palette_page_zoom_from_content_fit`]): its covering physical size is at most one pixel over
/// the content as drawn, which here is under [`PAGE_ZOOM_TOLERANCE`].
const PAGE_ZOOM_MIN_CSS_EXTENT: f64 = 96.0;

/// Two page zooms closer than this are the same zoom: one font-DPI step (1/96).
pub(crate) const PAGE_ZOOM_TOLERANCE: f64 = 1.0 / 96.0;

/// The page zooms that are believed (paletteDrawRatio.ts accepts ratios 0.5 to 8).
const PAGE_ZOOM_RANGE: RangeInclusive<f64> = 0.25..=8.0;

/// The smallest a scrolling inspector may be resized to, in CSS px (its builder's
/// `min_inner_size` at zoom 1; [`inspector_min_size`] at any other).
pub(crate) const TOOLSET_INSPECTOR_MIN_SIZE: (f64, f64) = (96.0, 56.0);

/// The `sizeUnit` a saved resizable-palette size carries when it is CSS px. Sizes saved by older
/// builds carry none: they are the window's logical size ([`SavedToolsetSize`]).
pub(crate) const CSS_SIZE_UNIT: &str = "css";

/// How much larger than its window's own scale a palette page is drawn: physical px per CSS px over
/// the window's scale. A fixed palette's content fit (resize_toolset_window) sends its CSS size and,
/// when the page is drawn at another ratio than GTK's scale, the physical size covering it
/// (`contentPhysicalSize`, each side `ceil(css x ratio)`). `None` (nothing learned) off Linux, with
/// no physical size (the page is drawn at GTK's scale, or could not be measured: the page does not
/// say which), or when the longer side is under [`PAGE_ZOOM_MIN_CSS_EXTENT`] CSS px, where one
/// pixel of that rounding is more than [`PAGE_ZOOM_TOLERANCE`].
pub(crate) fn palette_page_zoom_from_content_fit(
    platform: ContentFitPlatform,
    requested: Option<(u32, u32)>,
    css: (f64, f64),
    window_scale: f64,
) -> Option<f64> {
    if platform != ContentFitPlatform::Linux || !(window_scale.is_finite() && window_scale > 0.0) {
        return None;
    }
    let (width, height) = requested?;
    let (physical, css) = if css.0 >= css.1 {
        (width, css.0)
    } else {
        (height, css.1)
    };
    if !css.is_finite() || css < PAGE_ZOOM_MIN_CSS_EXTENT || physical == 0 {
        return None;
    }
    let zoom = f64::from(physical) / css / window_scale;
    PAGE_ZOOM_RANGE.contains(&zoom).then_some(zoom)
}

/// The logical window size (tao's units, which a builder and `set_size(LogicalSize)` take) of a
/// resizable palette whose page is `css` CSS px, drawn at `zoom`.
pub(crate) fn resizable_toolset_logical_size(css: (f64, f64), zoom: f64) -> (f64, f64) {
    let zoom = valid_page_zoom(zoom);
    (css.0 * zoom, css.1 * zoom)
}

/// [`resizable_toolset_logical_size`] reversed: the CSS size of a resizable palette whose window is
/// `logical` (tao's units) and whose page is drawn at `zoom`.
pub(crate) fn resizable_toolset_css_size(logical: (f64, f64), zoom: f64) -> (f64, f64) {
    let zoom = valid_page_zoom(zoom);
    (logical.0 / zoom, logical.1 / zoom)
}

/// [`TOOLSET_INSPECTOR_MIN_SIZE`] as a logical window size at `zoom`: the same CSS floor.
pub(crate) fn inspector_min_size(zoom: f64) -> (f64, f64) {
    resizable_toolset_logical_size(TOOLSET_INSPECTOR_MIN_SIZE, zoom)
}

fn valid_page_zoom(zoom: f64) -> f64 {
    if zoom.is_finite() && PAGE_ZOOM_RANGE.contains(&zoom) {
        zoom
    } else {
        1.0
    }
}

fn same_zoom(a: f64, b: f64) -> bool {
    (a - b).abs() < PAGE_ZOOM_TOLERANCE
}

/// A resizable palette's saved size as read from toolbar-state.json: `marked_css` when it carries
/// [`CSS_SIZE_UNIT`]. An unmarked size was saved by an older build in the window's logical px; at
/// KDE 150% under XWayland that is 1.5 times the CSS width the user saw, so it is opened in those
/// units, exactly as wide as before, and never rescaled by a zoom learned later.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SavedToolsetSize {
    pub(crate) size: (f64, f64),
    pub(crate) marked_css: bool,
}

/// The size [`ResizableToolsetZoom::size_to_save`] gives a resizable palette's frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum SizeToSave {
    /// CSS px, saved with [`CSS_SIZE_UNIT`].
    Css((f64, f64)),
    /// The window's logical px, saved unmarked: a palette opened at an older build's size while the
    /// page zoom is still unknown keeps that build's units.
    WindowLogical((f64, f64)),
}

impl SizeToSave {
    pub(crate) fn size(self) -> (f64, f64) {
        match self {
            Self::Css(size) | Self::WindowLogical(size) => size,
        }
    }

    pub(crate) fn unit(self) -> Option<String> {
        match self {
            Self::Css(_) => Some(CSS_SIZE_UNIT.to_string()),
            Self::WindowLogical(_) => None,
        }
    }
}

/// The page zoom learned in an earlier session, with GTK's font DPI (`gtk-xft-dpi`, 1024ths of a
/// dot per inch) it was measured at: KDE sets that DPI from its global scale, so a scale changed
/// since then shows as another DPI and the remembered zoom is not used ([`ResizableToolsetZoom::seed`]).
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PersistedPageZoom {
    pub(crate) zoom: f64,
    pub(crate) font_dpi: i32,
}

/// How a resizable palette's frame was sized.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Sizing {
    /// From a CSS size at this zoom: its CSS size is its logical size over the zoom.
    Zoom(f64),
    /// From an older build's unmarked size, in the window's logical px ([`SavedToolsetSize`]).
    Legacy,
}

/// What [`ResizableToolsetZoom::begin_build`] gives the builder: the logical size and minimum size.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct BuildSize {
    pub(crate) logical: (f64, f64),
    pub(crate) min: (f64, f64),
}

/// The page zoom known this session, and how each resizable palette's frame was sized. A resizable
/// palette can be built before any fixed palette has fitted (a relaunch opens them together), so it
/// is built at the zoom known then (the remembered one, else 1); when a content fit learns another
/// zoom, every palette sized with a different one is rescaled to it, keeping its CSS size.
#[derive(Debug, Default)]
pub(crate) struct ResizableToolsetZoom {
    learned: Option<f64>,
    sized_with: HashMap<String, Sizing>,
    /// Palettes being built, with the zoom they are built at. A zoom learned meanwhile cannot
    /// rescale a window that does not exist yet, so [`Self::finish_build`] reports it instead.
    building: HashMap<String, f64>,
}

impl ResizableToolsetZoom {
    /// The zoom a resizable palette built now is sized with.
    pub(crate) fn current(&self) -> f64 {
        self.learned.unwrap_or(1.0)
    }

    /// The zoom known on `platform`: 1 on macOS and Windows, where the page is always drawn at the
    /// window's scale; on Linux the one learned or remembered, if any.
    fn known(&self, platform: ContentFitPlatform) -> Option<f64> {
        match platform {
            ContentFitPlatform::MacOs | ContentFitPlatform::Windows => Some(1.0),
            ContentFitPlatform::Linux => self.learned,
        }
    }

    /// Start with the zoom an earlier session learned, when nothing is known yet: Linux only, and
    /// only at the font DPI it was measured at. Returns whether it was taken.
    pub(crate) fn seed(
        &mut self,
        platform: ContentFitPlatform,
        persisted: Option<PersistedPageZoom>,
        font_dpi: Option<i32>,
    ) -> bool {
        let Some(persisted) = persisted else {
            return false;
        };
        let usable = platform == ContentFitPlatform::Linux
            && self.learned.is_none()
            && font_dpi == Some(persisted.font_dpi)
            && persisted.zoom.is_finite()
            && PAGE_ZOOM_RANGE.contains(&persisted.zoom);
        if usable {
            self.learned = Some(persisted.zoom);
        }
        usable
    }

    /// Size the palette `label` about to be built, in one step with recording it, so a zoom
    /// learned while it is built is never lost ([`Self::finish_build`]). Its saved size if any,
    /// else `registry_default` (CSS px). An unmarked saved size equal to the registry's default is
    /// CSS px too: older builds seeded the file with it.
    pub(crate) fn begin_build(
        &mut self,
        label: &str,
        saved: Option<SavedToolsetSize>,
        registry_default: (f64, f64),
    ) -> BuildSize {
        let zoom = self.current();
        let (logical, sizing) = match saved {
            Some(saved) if !saved.marked_css && !same_size(saved.size, registry_default) => {
                (saved.size, Sizing::Legacy)
            }
            Some(saved) => (
                resizable_toolset_logical_size(saved.size, zoom),
                Sizing::Zoom(zoom),
            ),
            None => (
                resizable_toolset_logical_size(registry_default, zoom),
                Sizing::Zoom(zoom),
            ),
        };
        self.sized_with.insert(label.to_string(), sizing);
        self.building.insert(label.to_string(), zoom);
        BuildSize {
            logical,
            min: inspector_min_size(zoom),
        }
    }

    /// `label`'s window was built. Returns the factor its logical size (and minimum) must still be
    /// scaled by when a zoom other than the one it was built at was learned meanwhile.
    pub(crate) fn finish_build(&mut self, label: &str) -> Option<f64> {
        let built = self.building.remove(label)?;
        match self.sized_with.get(label) {
            Some(Sizing::Zoom(now)) if !same_zoom(*now, built) => Some(now / built),
            _ => None,
        }
    }

    /// Drop everything known about `label`: its build failed, or its window was destroyed.
    pub(crate) fn forget(&mut self, label: &str) {
        self.sized_with.remove(label);
        self.building.remove(label);
    }

    /// The logical size of `saved` for the palette `label` (a recovery returning a fitted palette
    /// to its saved frame): CSS px at the zoom its frame was sized with; an unmarked size in its
    /// own units, unless `label` was opened from it as CSS px ([`Self::begin_build`]).
    pub(crate) fn saved_logical_size(&self, label: &str, saved: SavedToolsetSize) -> (f64, f64) {
        // Only a palette opened from an unmarked size other than the default is sized `Legacy`,
        // and only such a palette saves unmarked sizes ([`Self::size_to_save`]).
        match (self.sized_with.get(label), saved.marked_css) {
            (Some(Sizing::Zoom(zoom)), _) => resizable_toolset_logical_size(saved.size, *zoom),
            (_, true) => resizable_toolset_logical_size(saved.size, self.current()),
            (_, false) => saved.size,
        }
    }

    /// The size to save for `label`'s frame, `logical` px. A palette opened from an older build's
    /// size keeps those units until the page zoom is known (always off Linux), then is saved, and
    /// from then on sized, as CSS px.
    pub(crate) fn size_to_save(
        &mut self,
        label: &str,
        logical: (f64, f64),
        platform: ContentFitPlatform,
    ) -> SizeToSave {
        let zoom = match self.sized_with.get(label) {
            Some(Sizing::Zoom(zoom)) => *zoom,
            Some(Sizing::Legacy) => match self.known(platform) {
                Some(zoom) => {
                    self.sized_with
                        .insert(label.to_string(), Sizing::Zoom(zoom));
                    zoom
                }
                None => return SizeToSave::WindowLogical(logical),
            },
            None => self.current(),
        };
        SizeToSave::Css(resizable_toolset_css_size(logical, zoom))
    }

    /// The logical minimum size of `label`'s frame: the CSS floor at the zoom it was sized with
    /// (the current zoom for one opened at an older build's size, whose page is drawn at it too).
    pub(crate) fn min_size_of(&self, label: &str) -> (f64, f64) {
        match self.sized_with.get(label) {
            Some(Sizing::Zoom(zoom)) => inspector_min_size(*zoom),
            _ => inspector_min_size(self.current()),
        }
    }

    /// Learn `zoom` from a real measurement. `None` when it is the zoom already known; otherwise
    /// each built palette sized with another zoom and the factor its logical size must be scaled by
    /// to keep its CSS size, now recorded as sized with `zoom`. A palette still being built is
    /// recorded too but left to [`Self::finish_build`]; one opened at an older build's size keeps
    /// its size.
    ///
    /// A `zoom` of 1 after another zoom would reset to it (back to 100%), but the page never sends
    /// one today: a page drawn at the window's own scale sends no physical size
    /// (`linuxPalettePixelRatio` in paletteDrawRatio.ts returns undefined at ratio 1), so
    /// [`palette_page_zoom_from_content_fit`] learns nothing from it. A scale changed back to 100%
    /// within a session therefore keeps the earlier zoom until the next launch, where the
    /// remembered zoom is refused at the new font DPI ([`Self::seed`]).
    pub(crate) fn learn(&mut self, zoom: f64) -> Option<Vec<(String, f64)>> {
        let zoom = valid_page_zoom(zoom);
        // With nothing learned every palette is sized at 1, so measuring 1 changes none.
        // A zoom within a DPI step of the known one is that zoom: keeping it stops drift.
        if same_zoom(self.current(), zoom) {
            self.learned.get_or_insert(zoom);
            return None;
        }
        self.learned = Some(zoom);
        let building = &self.building;
        let mut rescaled = self
            .sized_with
            .iter_mut()
            .filter_map(|(label, sizing)| match sizing {
                Sizing::Zoom(sized) if !same_zoom(*sized, zoom) => {
                    let factor = zoom / *sized;
                    *sizing = Sizing::Zoom(zoom);
                    (!building.contains_key(label)).then(|| (label.clone(), factor))
                }
                _ => None,
            })
            .collect::<Vec<_>>();
        rescaled.sort_by(|a, b| a.0.cmp(&b.0));
        Some(rescaled)
    }
}

fn same_size(a: (f64, f64), b: (f64, f64)) -> bool {
    (a.0 - b.0).abs() < 0.5 && (a.1 - b.1).abs() < 0.5
}

static RESIZABLE_TOOLSET_ZOOM: LazyLock<Mutex<ResizableToolsetZoom>> =
    LazyLock::new(|| Mutex::new(ResizableToolsetZoom::default()));

/// Run `task` on the session's zoom state. Never call a window method inside it: a resize can
/// re-enter a window event handler that takes this lock again.
pub(crate) fn with_state<T>(task: impl FnOnce(&mut ResizableToolsetZoom) -> T) -> T {
    task(
        &mut RESIZABLE_TOOLSET_ZOOM
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    )
}

/// GTK's font DPI (`gtk-xft-dpi`), read on the main thread: what a remembered zoom is checked
/// against ([`PersistedPageZoom`]). `None` off Linux and when GTK has no settings.
#[cfg(target_os = "linux")]
fn font_dpi<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<i32> {
    super::run_on_main_thread_blocking(app, || {
        use gtk::glib::prelude::ObjectExt;
        let dpi: i32 = gtk::Settings::default()?.property("gtk-xft-dpi");
        (dpi > 0).then_some(dpi)
    })
    .ok()
    .flatten()
}

#[cfg(not(target_os = "linux"))]
fn font_dpi<R: Runtime>(_app: &tauri::AppHandle<R>) -> Option<i32> {
    None
}

/// Size the resizable palette `label` about to be built ([`ResizableToolsetZoom::begin_build`]),
/// first taking the zoom an earlier session remembered when none is known yet (Linux).
pub(crate) fn begin_build<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
    saved: Option<SavedToolsetSize>,
    registry_default: (f64, f64),
    remembered: Option<PersistedPageZoom>,
) -> BuildSize {
    let platform = ContentFitPlatform::current();
    if platform == ContentFitPlatform::Linux
        && remembered.is_some()
        && with_state(|state| state.learned.is_none())
    {
        // Read before the lock: the read waits on the main thread.
        let dpi = font_dpi(app);
        with_state(|state| state.seed(platform, remembered, dpi));
    }
    with_state(|state| state.begin_build(label, saved, registry_default))
}

/// `window` (the palette `label`, built at `built`) exists now: apply a zoom learned while it was
/// built ([`ResizableToolsetZoom::finish_build`]), and keep the grown frame inside its work area as
/// [`learn_palette_page_zoom`] keeps a built one. `requested` is the position the creation clamp
/// started from, `saved` whether that was the user's saved position, and `native_wayland` whether
/// the compositor places the window (ChemDraft then sets only its size).
///
/// The window has not been mapped yet, so its frame cannot be read back (on X11 tao's `outer_size`
/// is no reading until the first configure event): the grown frame is clamped from the creation
/// request instead, exactly as the build would have clamped it had the zoom been known.
pub(crate) fn finish_build<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
    label: &str,
    built: BuildSize,
    requested: super::ToolsetWindowPosition,
    saved: bool,
    native_wayland: bool,
) {
    let Some(factor) = with_state(|state| state.finish_build(label)) else {
        return;
    };
    let min = with_state(|state| state.min_size_of(label));
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(min.0, min.1)));
    let grown = (built.logical.0 * factor, built.logical.1 * factor);
    #[cfg(not(windows))]
    {
        if native_wayland {
            let _ = window.set_size(tauri::LogicalSize::new(grown.0, grown.1));
            return;
        }
        let (position, width, height) =
            super::clamp_creation_toolset_frame(app, label, requested, grown, true, saved, true);
        super::palette_frame_log(format_args!(
            "page-zoom-build label={label} factor={factor} \
             logical=({:.1},{:.1}) -> ({:.1},{:.1}) clamped=({width:.1},{height:.1}) \
             at=({:.1},{:.1})",
            built.logical.0, built.logical.1, grown.0, grown.1, position.x, position.y
        ));
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        let _ = window.set_position(tauri::LogicalPosition::new(position.x, position.y));
    }
    // Not reached today (a page zoom is learned only on Linux). A Windows palette is placed in
    // physical px (clamp_windows_toolset_frame), so a grown one is recovered as the learn path
    // recovers it.
    #[cfg(windows)]
    {
        let _ = (requested, saved, native_wayland);
        let _ = window.set_size(tauri::LogicalSize::new(grown.0, grown.1));
        super::recover_offscreen_toolset_window(app, window, true, "page zoom");
    }
}

/// Store `zoom` as the page zoom remembered for the next launch, with the font DPI it was measured
/// at. When the DPI cannot be read the stored value stays as it is: a zoom remembered at a DPI
/// that may still be current is not erased by a failed read.
fn remember_page_zoom(stored: &mut Option<PersistedPageZoom>, zoom: f64, font_dpi: Option<i32>) {
    if let Some(font_dpi) = font_dpi {
        *stored = Some(PersistedPageZoom { zoom, font_dpi });
    }
}

/// Learn the page zoom a fixed palette's content fit measured
/// ([`palette_page_zoom_from_content_fit`]), remember it for the next launch, and rescale every
/// resizable palette sized with another zoom so it keeps its CSS size, then keep it inside its work
/// area as the inspector clamp does. Its Resized event saves the same CSS size again. A no-op off
/// Linux, where nothing is learned.
pub(crate) fn learn_palette_page_zoom<R: Runtime>(app: &tauri::AppHandle<R>, zoom: Option<f64>) {
    let Some(zoom) = zoom else {
        return;
    };
    let Some(rescaled) = with_state(|state| state.learn(zoom)) else {
        return;
    };
    let zoom = valid_page_zoom(zoom);
    match font_dpi(app) {
        Some(dpi) => {
            if let Err(error) = super::update_toolset_layout_state(app, move |layout| {
                remember_page_zoom(&mut layout.palette_page_zoom, zoom, Some(dpi));
            }) {
                eprintln!("Could not remember the ChemDraft palette page zoom: {error}");
            }
        }
        None => super::palette_frame_log(format_args!(
            "page-zoom zoom={zoom} not-remembered=font-dpi-unreadable"
        )),
    }
    for (label, factor) in rescaled {
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
            continue;
        };
        let logical = size.to_logical::<f64>(scale);
        super::palette_frame_log(format_args!(
            "page-zoom label={label} zoom={zoom} factor={factor} \
             logical=({:.1},{:.1}) -> ({:.1},{:.1})",
            logical.width,
            logical.height,
            logical.width * factor,
            logical.height * factor
        ));
        let min = with_state(|state| state.min_size_of(&label));
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(min.0, min.1)));
        let _ = window.set_size(tauri::LogicalSize::new(
            logical.width * factor,
            logical.height * factor,
        ));
        if window.is_visible().unwrap_or(false) {
            super::recover_offscreen_toolset_window(app, &window, true, "page zoom");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SETTINGS: &str = "toolset-core-drawnStructureSettings";
    const INSPECTOR: &str = "toolset-core-molecularInspector";
    const DEFAULT: (f64, f64) = (520.0, 640.0);

    fn css(size: (f64, f64)) -> Option<SavedToolsetSize> {
        Some(SavedToolsetSize {
            size,
            marked_css: true,
        })
    }

    fn unmarked(size: (f64, f64)) -> Option<SavedToolsetSize> {
        Some(SavedToolsetSize {
            size,
            marked_css: false,
        })
    }

    fn built(state: &mut ResizableToolsetZoom, label: &str, saved: Option<SavedToolsetSize>) {
        state.begin_build(label, saved, DEFAULT);
        assert_eq!(state.finish_build(label), None);
    }

    #[test]
    fn the_page_zoom_is_learned_only_from_a_linux_content_fit_drawn_above_gtks_scale() {
        let main = (1306.0, 60.0);
        // KDE on XWayland at 150%: GTK scale 1, the page drawn at 1.5 (1959 x 90 physical).
        let zoom = palette_page_zoom_from_content_fit(
            ContentFitPlatform::Linux,
            Some((1959, 90)),
            main,
            1.0,
        )
        .unwrap();
        assert!((zoom - 1.5).abs() < PAGE_ZOOM_TOLERANCE, "{zoom}");
        // 250%: GTK scale 2, the page drawn at 2.5.
        let zoom = palette_page_zoom_from_content_fit(
            ContentFitPlatform::Linux,
            Some((3265, 150)),
            main,
            2.0,
        )
        .unwrap();
        assert!((zoom - 1.25).abs() < PAGE_ZOOM_TOLERANCE, "{zoom}");
        // A tall palette is judged on its height.
        let zoom = palette_page_zoom_from_content_fit(
            ContentFitPlatform::Linux,
            Some((144, 630)),
            (96.0, 420.0),
            1.0,
        )
        .unwrap();
        assert!((zoom - 1.5).abs() < PAGE_ZOOM_TOLERANCE, "{zoom}");
        // Nothing learned: the CSS path (no physical size), macOS and Windows (whose physical
        // size is the window's own scale), a palette too small to measure, a bad scale.
        assert_eq!(
            palette_page_zoom_from_content_fit(ContentFitPlatform::Linux, None, main, 1.0),
            None
        );
        for platform in [ContentFitPlatform::MacOs, ContentFitPlatform::Windows] {
            assert_eq!(
                palette_page_zoom_from_content_fit(platform, Some((1959, 90)), main, 1.0),
                None
            );
        }
        assert_eq!(
            palette_page_zoom_from_content_fit(
                ContentFitPlatform::Linux,
                Some((60, 30)),
                (40.0, 20.0),
                1.0
            ),
            None
        );
        assert_eq!(
            palette_page_zoom_from_content_fit(
                ContentFitPlatform::Linux,
                Some((1959, 90)),
                main,
                0.0
            ),
            None
        );
    }

    #[test]
    fn drawn_structure_settings_opens_at_least_as_wide_at_150_percent_as_at_100() {
        // Its default (and a size saved by this build) is 520 CSS px wide. At 100% that is 520
        // logical (= physical) px; at KDE 150% under XWayland (GTK scale 1, page zoom 1.5) it
        // must be 780 physical px, not 520.
        let at_100 = resizable_toolset_logical_size(DEFAULT, 1.0);
        let at_150 = resizable_toolset_logical_size(DEFAULT, 1.5);
        assert_eq!(at_100, DEFAULT);
        assert_eq!(at_150, (780.0, 960.0));
        assert!(at_150.0 / 1.5 >= at_100.0);
        // Saving converts back: the size saved is the CSS size the page shows.
        assert_eq!(resizable_toolset_css_size(at_150, 1.5), DEFAULT);
        let saved = resizable_toolset_css_size((802.0, 960.0), 1.5);
        assert_eq!(resizable_toolset_logical_size(saved, 1.5), (802.0, 960.0));
        // macOS, Windows and whole GTK scales (zoom 1): the same numbers as before.
        for size in [(520.0, 640.0), (333.5, 401.25)] {
            assert_eq!(resizable_toolset_logical_size(size, 1.0), size);
            assert_eq!(resizable_toolset_css_size(size, 1.0), size);
        }
        // An unusable zoom is 1.
        assert_eq!(resizable_toolset_logical_size(DEFAULT, f64::NAN), DEFAULT);
        assert_eq!(resizable_toolset_logical_size(DEFAULT, 0.0), DEFAULT);
    }

    #[test]
    fn a_resizable_palette_built_before_the_zoom_was_learned_is_rescaled_once_it_is() {
        let mut state = ResizableToolsetZoom::default();
        // A first launch at 150%: both inspectors are built before Main's first content fit.
        assert_eq!(state.current(), 1.0);
        built(&mut state, SETTINGS, None);
        built(&mut state, INSPECTOR, css((300.0, 500.0)));
        // Main's fit measures 1.5: both grow by 1.5, keeping their CSS sizes.
        let rescaled = state.learn(1.5).unwrap();
        assert_eq!(
            rescaled,
            vec![(SETTINGS.to_string(), 1.5), (INSPECTOR.to_string(), 1.5)]
        );
        // Later fits measuring the same zoom (to within a DPI step) change nothing.
        assert_eq!(state.learn(1.5), None);
        assert_eq!(state.learn(1.5 + 0.5 / 96.0), None);
        // A palette built after the zoom was learned is built at it and not rescaled again.
        let late = "toolset-core-late";
        let size = state.begin_build(late, None, DEFAULT);
        assert_eq!(size.logical, (780.0, 960.0));
        assert_eq!(state.finish_build(late), None);
        // The display scale changes to 175%: every resizable palette follows.
        let rescaled = state.learn(1.75).unwrap();
        assert_eq!(rescaled.len(), 3);
        for (_, factor) in rescaled {
            assert!((factor - 1.75 / 1.5).abs() < 1e-9);
        }
    }

    #[test]
    fn learning_one_after_another_zoom_rescales_back_to_one() {
        // State-machine behaviour only: the page sends no measurement at ratio 1 today
        // (linuxPalettePixelRatio returns undefined there), so no fit in the app reaches this.
        let mut state = ResizableToolsetZoom::default();
        built(&mut state, SETTINGS, None);
        assert_eq!(state.learn(1.5).unwrap().len(), 1);
        // Were 1 learned, the palette would shrink back to its CSS size at zoom 1.
        assert_eq!(
            state.learn(1.0).unwrap(),
            vec![(SETTINGS.to_string(), 1.0 / 1.5)]
        );
        assert_eq!(state.current(), 1.0);
        // Measuring 1 with nothing learned changes no palette.
        let mut fresh = ResizableToolsetZoom::default();
        built(&mut fresh, SETTINGS, None);
        assert_eq!(fresh.learn(1.0), None);
        assert_eq!(fresh.current(), 1.0);
    }

    #[test]
    fn a_zoom_learned_while_a_palette_is_built_is_not_lost() {
        let mut state = ResizableToolsetZoom::default();
        // Read and recorded in one step, at zoom 1.
        let size = state.begin_build(SETTINGS, None, DEFAULT);
        assert_eq!(size.logical, DEFAULT);
        // Main's first content fit learns 1.5 while the window is being built: it cannot be
        // rescaled yet, so it is not in the list...
        assert_eq!(state.learn(1.5), Some(Vec::new()));
        // ...and the builder scales it once the window exists.
        assert_eq!(state.finish_build(SETTINGS), Some(1.5));
        assert_eq!(state.min_size_of(SETTINGS), (144.0, 84.0));
        // Its size is then saved as the CSS size it shows, never a mix of units.
        assert_eq!(
            state.size_to_save(SETTINGS, (780.0, 960.0), ContentFitPlatform::Linux),
            SizeToSave::Css(DEFAULT)
        );
        // A build that failed leaves nothing behind.
        state.begin_build(INSPECTOR, None, DEFAULT);
        state.forget(INSPECTOR);
        assert_eq!(state.finish_build(INSPECTOR), None);
        assert_eq!(
            state.learn(2.0).unwrap(),
            vec![(SETTINGS.to_string(), 2.0 / 1.5)]
        );
    }

    #[test]
    fn an_unmarked_size_from_an_older_build_opens_at_its_old_width_and_a_marked_one_scales() {
        let mut state = ResizableToolsetZoom::default();
        // KDE 150% with the zoom remembered: an older build saved Drawn Structure Settings at the
        // window's 802 logical px (what the user saw). It opens at 802, not 1203.
        assert!(state.seed(
            ContentFitPlatform::Linux,
            Some(PersistedPageZoom {
                zoom: 1.5,
                font_dpi: 147_456
            }),
            Some(147_456)
        ));
        let legacy = state.begin_build(SETTINGS, unmarked((802.0, 960.0)), DEFAULT);
        assert_eq!(legacy.logical, (802.0, 960.0));
        assert_eq!(state.finish_build(SETTINGS), None);
        // A size this build saved is CSS px and opens at the zoom.
        let marked = state.begin_build(INSPECTOR, css((400.0, 600.0)), DEFAULT);
        assert_eq!(marked.logical, (600.0, 900.0));
        assert_eq!(state.finish_build(INSPECTOR), None);
        // An unmarked size equal to the registry default (seeded by an older build) is CSS px.
        let mut fresh = ResizableToolsetZoom {
            learned: Some(1.5),
            ..ResizableToolsetZoom::default()
        };
        let seeded = fresh.begin_build(SETTINGS, unmarked(DEFAULT), DEFAULT);
        assert_eq!(seeded.logical, (780.0, 960.0));
        assert_eq!(
            fresh.saved_logical_size(SETTINGS, unmarked(DEFAULT).unwrap()),
            (780.0, 960.0)
        );
        // A later zoom never rescales the old-units palette, and a recovery reads its size as is.
        let rescaled = state.learn(1.75).unwrap();
        assert_eq!(rescaled, vec![(INSPECTOR.to_string(), 1.75 / 1.5)]);
        assert_eq!(
            state.saved_logical_size(SETTINGS, unmarked((802.0, 960.0)).unwrap()),
            (802.0, 960.0)
        );
        assert_eq!(
            state.saved_logical_size(INSPECTOR, css((400.0, 600.0)).unwrap()),
            (700.0, 1050.0)
        );
        // With the zoom known, its next save is converted to CSS px and marked; from then on it is
        // sized like any other.
        assert_eq!(
            state.size_to_save(SETTINGS, (875.0, 1050.0), ContentFitPlatform::Linux),
            SizeToSave::Css((500.0, 600.0))
        );
        assert_eq!(state.learn(1.5).unwrap().len(), 2);
    }

    #[test]
    fn an_old_units_size_is_saved_in_old_units_until_the_zoom_is_known() {
        // Linux, nothing learned or remembered yet: its units cannot be converted, so it keeps
        // them, unmarked, and opens at the same width next time.
        let mut state = ResizableToolsetZoom::default();
        state.begin_build(SETTINGS, unmarked((802.0, 960.0)), DEFAULT);
        state.finish_build(SETTINGS);
        let save = state.size_to_save(SETTINGS, (810.0, 960.0), ContentFitPlatform::Linux);
        assert_eq!(save, SizeToSave::WindowLogical((810.0, 960.0)));
        assert_eq!(save.unit(), None);
        // macOS and Windows: the zoom is always 1, so it is saved as CSS px, the same numbers.
        for platform in [ContentFitPlatform::MacOs, ContentFitPlatform::Windows] {
            let mut state = ResizableToolsetZoom::default();
            state.begin_build(SETTINGS, unmarked((802.0, 960.0)), DEFAULT);
            state.finish_build(SETTINGS);
            let save = state.size_to_save(SETTINGS, (802.0, 960.0), platform);
            assert_eq!(save, SizeToSave::Css((802.0, 960.0)), "{platform:?}");
            assert_eq!(save.unit().as_deref(), Some(CSS_SIZE_UNIT));
        }
    }

    #[test]
    fn a_resizable_palette_is_never_rescaled_off_linux() {
        for platform in [ContentFitPlatform::MacOs, ContentFitPlatform::Windows] {
            let mut state = ResizableToolsetZoom::default();
            // Nothing is learned from a macOS or Windows content fit...
            assert_eq!(
                palette_page_zoom_from_content_fit(
                    platform,
                    Some((2612, 120)),
                    (1306.0, 60.0),
                    2.0
                ),
                None
            );
            // ...and nothing remembered is taken there.
            assert!(!state.seed(
                platform,
                Some(PersistedPageZoom {
                    zoom: 1.5,
                    font_dpi: 147_456
                }),
                Some(147_456)
            ));
            // So every size opens as it always did: an old unmarked one and a marked one alike.
            let legacy = state.begin_build(SETTINGS, unmarked((610.0, 700.0)), DEFAULT);
            assert_eq!(legacy.logical, (610.0, 700.0), "{platform:?}");
            let marked = state.begin_build(INSPECTOR, css((610.0, 700.0)), DEFAULT);
            assert_eq!(marked.logical, (610.0, 700.0), "{platform:?}");
            assert_eq!(marked.min, TOOLSET_INSPECTOR_MIN_SIZE);
        }
    }

    #[test]
    fn a_remembered_zoom_sizes_palettes_at_startup_only_at_the_font_dpi_it_was_measured_at() {
        let remembered = Some(PersistedPageZoom {
            zoom: 1.5,
            font_dpi: 147_456,
        });
        // KDE still at 150% (144 dpi): built at 1.5 straight away, so nothing grows when Main's
        // first content fit measures 1.5 again.
        let mut state = ResizableToolsetZoom::default();
        assert!(state.seed(ContentFitPlatform::Linux, remembered, Some(147_456)));
        let size = state.begin_build(SETTINGS, None, DEFAULT);
        assert_eq!(size.logical, (780.0, 960.0));
        assert_eq!(state.finish_build(SETTINGS), None);
        assert_eq!(state.learn(1.5), None);
        // KDE back at 100% (96 dpi), or no DPI known: the remembered zoom is not used.
        for dpi in [Some(98_304), None] {
            let mut state = ResizableToolsetZoom::default();
            assert!(!state.seed(ContentFitPlatform::Linux, remembered, dpi));
            assert_eq!(state.begin_build(SETTINGS, None, DEFAULT).logical, DEFAULT);
        }
        // A zoom measured this session wins over a remembered one.
        let mut state = ResizableToolsetZoom::default();
        state.learn(1.25);
        assert!(!state.seed(ContentFitPlatform::Linux, remembered, Some(147_456)));
        assert_eq!(state.current(), 1.25);
        // An unusable remembered zoom is ignored.
        let mut state = ResizableToolsetZoom::default();
        let bad = Some(PersistedPageZoom {
            zoom: f64::NAN,
            font_dpi: 147_456,
        });
        assert!(!state.seed(ContentFitPlatform::Linux, bad, Some(147_456)));
    }

    #[test]
    fn the_inspector_minimum_size_follows_the_page_zoom() {
        assert_eq!(inspector_min_size(1.0), TOOLSET_INSPECTOR_MIN_SIZE);
        assert_eq!(inspector_min_size(1.5), (144.0, 84.0));
        assert_eq!(inspector_min_size(f64::NAN), TOOLSET_INSPECTOR_MIN_SIZE);
        let mut state = ResizableToolsetZoom::default();
        state.learn(1.5);
        let size = state.begin_build(SETTINGS, None, DEFAULT);
        assert_eq!(size.min, (144.0, 84.0));
        state.finish_build(SETTINGS);
        assert_eq!(state.min_size_of(SETTINGS), (144.0, 84.0));
        state.learn(2.0);
        assert_eq!(state.min_size_of(SETTINGS), (192.0, 112.0));
        // An old-units palette's page is drawn at the current zoom too.
        state.begin_build(INSPECTOR, unmarked((700.0, 800.0)), DEFAULT);
        assert_eq!(state.min_size_of(INSPECTOR), (192.0, 112.0));
    }

    #[test]
    fn an_unreadable_font_dpi_keeps_the_remembered_zoom() {
        let earlier = PersistedPageZoom {
            zoom: 1.5,
            font_dpi: 147_456,
        };
        // GTK's DPI could not be read: the zoom remembered earlier stays, not erased.
        let mut stored = Some(earlier);
        remember_page_zoom(&mut stored, 1.75, None);
        assert_eq!(stored, Some(earlier));
        let mut nothing = None;
        remember_page_zoom(&mut nothing, 1.75, None);
        assert_eq!(nothing, None);
        // A readable DPI stores the new zoom with it.
        remember_page_zoom(&mut stored, 1.75, Some(168_960));
        assert_eq!(
            stored,
            Some(PersistedPageZoom {
                zoom: 1.75,
                font_dpi: 168_960
            })
        );
    }

    #[test]
    fn a_persisted_page_zoom_round_trips_in_camel_case() {
        let zoom = PersistedPageZoom {
            zoom: 1.5,
            font_dpi: 147_456,
        };
        let json = serde_json::to_string(&zoom).unwrap();
        assert_eq!(json, r#"{"zoom":1.5,"fontDpi":147456}"#);
        assert_eq!(
            serde_json::from_str::<PersistedPageZoom>(&json).unwrap(),
            zoom
        );
    }
}
