import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";

/**
 * One placement rule for every palette popover (toolbar flyouts, color pickers, the E/Z menu) and
 * the palette tooltip: the VISIBLE frame of the final, content-fit window must lie completely inside
 * the work area of the monitor its anchor is on (taskbar, menu bar and Dock excluded). On Windows
 * that frame is not the window's outer rectangle (`PopoverFrameInsets`).
 *
 * Everything here is in ChemDraft's global logical space, the one `window_logical_position`,
 * `monitor_logical_bounds_at` and `set_current_window_global_position` use: on each monitor its
 * physical pixels divided by that monitor's own scale. Anchors arrive in that space already (the
 * opener adds its CSS offsets times `cssToNativeLogicalFactor`), and the work area comes from the
 * destination monitor (`monitorPlacementAreaAt`). Only the window's own extent has to be converted
 * here, from its CSS measurement (`popoverLogicalSize`).
 */

export interface PlacementBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PlacementSize {
  width: number;
  height: number;
}

/**
 * Where a window's VISIBLE frame sits relative to the position it is placed at and the content size
 * it is given, in the same logical units: placed at (x, y) with content size (w, h), the visible
 * frame spans `x + left .. x + left + w + right` and `y + top .. y + top + h + bottom`. The native
 * side measures it (`window_logical_position`'s `frame`). A Windows window's position is its OUTER
 * rectangle, invisible resize border included (11 px at 200%), and its visible border adds a few
 * pixels to the content; borderless macOS and Linux windows have none. Missing means all zero.
 */
export interface PopoverFrameInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where a popover goes. `x`/`y` is its preferred top-left (under, or beside, its anchor). */
export interface PopoverPlacementAnchor {
  x: number;
  y: number;
  /** Where the popover's RIGHT edge goes when it flips to the other side of its anchor. Only a
   *  side-opening popover has one; one that opens below shifts left instead. */
  flipX?: number;
  /** Where the popover's BOTTOM edge goes when it flips above its anchor. */
  flipY?: number;
  /** The control the popover opens from, when the opener measured it (`popoverScreenAnchor`). */
  rect?: PlacementBounds;
  /** Linux at a fractional KDE scale: native logical pixels per CSS pixel the popover's page is
   *  drawn at, from the opener's measured ratio (`linuxDrawnContentScale`). The popover sizes its
   *  window and is placed with it (`popoverLogicalSize`). Missing: CSS px = logical px, as before. */
  linuxContentScale?: number;
}

/** How one axis was resolved, for diagnostics and tests. */
export type AxisPlacement = "preferred" | "flipped" | "clamped" | "pinned";

export interface PopoverPlacement {
  x: number;
  y: number;
  horizontal: AxisPlacement;
  vertical: AxisPlacement;
}

/** Space between a popover and the control it opens from, in CSS pixels at the opener. */
export const POPOVER_ANCHOR_GAP = 4;

/**
 * The work area of the monitor under a popover's anchor (taskbar, Dock and menu bar excluded),
 * with the scale the native side measured for that monitor and the popover window's own
 * visible-frame insets (`popoverWorkAreaAt`). When no monitor is found, the calling window's own
 * work area comes back with only an `estimatedScale` (its page ratio, which Windows Text size can
 * enlarge), never a measured `scale` or a frame.
 */
export type PopoverWorkArea = PlacementBounds & { scale?: number; estimatedScale?: number; frame?: PopoverFrameInsets };

/** Where {@link placeAnchoredPopover} puts a popover, and on which side of its control. */
export interface AnchoredPopoverPlacement {
  x: number;
  y: number;
  side: "below" | "above";
}

// Logical work areas are physical pixels divided by the scale, so 2048 / 1.5 * 1.5 can come back
// as 2047.9999…; this keeps such values on their own pixel.
const EPSILON = 1e-6;

const finitePositive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

/** Whether every edge of a rectangle is a finite number. */
const finiteBounds = (rect: PlacementBounds | undefined): rect is PlacementBounds =>
  rect !== undefined && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite);

const rectCenter = (rect: PlacementBounds): { x: number; y: number } =>
  ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });

/** Convert a page measurement to whole device pixels that cover it. */
export function contentPhysicalSize(size: PlacementSize, pixelRatio: number): PlacementSize {
  const ratio = finitePositive(pixelRatio) ? pixelRatio : 1;
  const coveringExtent = (length: number) => Math.max(length > 0 ? 1 : 0, Math.ceil(length * ratio));
  return { width: coveringExtent(size.width), height: coveringExtent(size.height) };
}

/**
 * The logical size a macOS or Linux popover or tooltip window is given for content measuring
 * `cssSize` CSS px: whole CSS pixels, except on Linux with a `linuxContentScale`
 * (`PopoverPlacementAnchor.linuxContentScale`), where WebKitGTK draws each CSS pixel that many
 * logical pixels wide (KDE on XWayland at 150%: GTK's scale 1, the page drawn at 1.5), and the
 * window covers the content as drawn. Windows sizes in device pixels instead (`contentPhysicalSize`).
 */
export function drawnWindowLogicalSize(
  cssSize: PlacementSize, platform: ShortcutPlatform, linuxContentScale?: number
): PlacementSize {
  if (platform === "linux" && finitePositive(linuxContentScale) && linuxContentScale !== 1) {
    // EPSILON: 81.6 x 1.25 comes back as 102.00000000000001, which is 102 logical pixels, not 103.
    const covering = (length: number) => Math.max(length > 0 ? 1 : 0, Math.ceil(length * linuxContentScale - EPSILON));
    return { width: covering(cssSize.width), height: covering(cssSize.height) };
  }
  return { width: Math.ceil(cssSize.width), height: Math.ceil(cssSize.height) };
}

/**
 * The smallest window the native side gives a palette popover, in logical px (lib.rs,
 * toolset_popover_window_config: `min_width` 96, `min_height` 56). A flyout measuring less still
 * gets a window this big.
 */
export const POPOVER_NATIVE_MIN_LOGICAL_SIZE: Readonly<PlacementSize> = { width: 96, height: 56 };

/** Whether a Linux popover is drawn at a fractional KDE scale (`linuxContentScale`, not 1). */
const linuxDrawnScale = (platform: ShortcutPlatform, linuxContentScale: number | undefined): number | undefined =>
  platform === "linux" && finitePositive(linuxContentScale) && linuxContentScale !== 1 ? linuxContentScale : undefined;

/**
 * Linux at a fractional KDE scale: the largest CSS extent a popover's content may show so that its
 * window, drawn at `linuxContentScale`, fits inside the work area `area` (logical px) in both
 * dimensions; the content scrolls inside it beyond that. Undefined (no cap, as before) everywhere
 * else and without a usable work area.
 *
 * linux-hidpi-scale: a 180 x 438 CSS flyout at 150% on a 1280 x 600 work area got a 270 x 657
 * window, pinned to the work area's top, and lost its bottom 57 px.
 */
export function linuxPopoverCssCap(
  area: PlacementBounds | undefined, platform: ShortcutPlatform, linuxContentScale: number | undefined
): PlacementSize | undefined {
  const scale = linuxDrawnScale(platform, linuxContentScale);
  if (scale === undefined || !finiteBounds(area)) return undefined;
  const width = Math.floor((area.right - area.left) / scale + EPSILON);
  const height = Math.floor((area.bottom - area.top) / scale + EPSILON);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/**
 * The extent, in global logical units of the destination monitor, of a popover window sized to a
 * CSS measurement the way the popover sizes itself. Windows fits the window in device pixels with
 * the page's own CSS-to-device ratio (`contentPhysicalSize`; Text size above 100% makes that ratio
 * larger than the monitor scale), and the window then spans those pixels divided by the scale of
 * the monitor it is on. macOS and Linux size in logical units (`drawnWindowLogicalSize`): whole CSS
 * pixels, times the drawn scale on Linux at a fractional KDE scale.
 */
export function popoverLogicalSize(
  cssSize: PlacementSize,
  { platform, pageRatio, monitorScale, linuxContentScale }: {
    platform: ShortcutPlatform; pageRatio: number; monitorScale?: number; linuxContentScale?: number;
  }
): PlacementSize {
  if (platform === "windows") {
    const physical = contentPhysicalSize(cssSize, pageRatio);
    // Without the monitor's scale (an older native side), assume no Text scaling.
    const scale = finitePositive(monitorScale) ? monitorScale : finitePositive(pageRatio) ? pageRatio : 1;
    return { width: physical.width / scale, height: physical.height / scale };
  }
  const drawn = drawnWindowLogicalSize(cssSize, platform, linuxContentScale);
  // Linux at a fractional KDE scale: placed with the size the native window really gets. The Group
  // flyout's 93 x 51 (125%) was placed for 93 px at the work area's right edge, and its 96 px window
  // ran 3 px past it. (At 100% and off Linux the size stays the content's, as before.)
  if (linuxDrawnScale(platform, linuxContentScale) === undefined) return drawn;
  return {
    width: Math.max(drawn.width, POPOVER_NATIVE_MIN_LOGICAL_SIZE.width),
    height: Math.max(drawn.height, POPOVER_NATIVE_MIN_LOGICAL_SIZE.height)
  };
}

/**
 * How many whole CSS pixels of a row that starts at the window's content left are on screen: from
 * the content's left to the work area's right edge. `windowLeft` is the window's outer left and
 * `workArea` its monitor's work area, both in the same native logical space; `contentLeft` is the
 * row's CSS offset from the outer left; `factor` is native logical units per CSS pixel
 * (`cssToNativeLogicalFactor`). Never negative; `undefined` when an input is not a finite number or
 * the factor is not positive. A fixed toolbar keeps its natural width past the edge (owner decision,
 * 1.2.3); this caps only a row inside it, such as the customize bar, so its far end stays reachable.
 */
export function onScreenRowWidth(
  windowLeft: number,
  contentLeft: number,
  workArea: PlacementBounds,
  factor: number
): number | undefined {
  if (![windowLeft, contentLeft, workArea.right].every(Number.isFinite) || !finitePositive(factor)) return undefined;
  return Math.max(0, Math.floor((workArea.right - windowLeft) / factor - contentLeft));
}

/**
 * One axis: keep the preferred start when the whole visible extent fits; past the far edge, flip to
 * the other side of the anchor when that fits; otherwise clamp into the area. A visible extent at
 * least as large as the area is pinned to its start edge (the content keeps its own scrolling),
 * never shrunk. `margin` is a gap kept from both edges while it fits.
 *
 * `preferred`, `flipEnd` and the result are window positions; the visible frame starts `insetStart`
 * after the position and ends `insetEnd` past the content (`PopoverFrameInsets`), and it is the
 * visible frame that must lie inside the area. A flip still puts the content's far edge at
 * `flipEnd`, the way the anchor's own position is the window's.
 */
function placeAxis(
  preferred: number, extent: number, flipEnd: number | undefined, start: number, end: number, margin: number,
  insetStart = 0, insetEnd = 0
): { at: number; placement: AxisPlacement } {
  const room = end - start;
  const visibleExtent = extent + insetEnd;
  if (visibleExtent >= room) return { at: start - insetStart, placement: "pinned" };
  const gap = Math.max(0, Math.min(margin, (room - visibleExtent) / 2));
  const min = start + gap - insetStart;
  const max = end - gap - insetStart - visibleExtent;
  if (preferred >= min && preferred <= max) return { at: preferred, placement: "preferred" };
  if (preferred > max && flipEnd !== undefined && Number.isFinite(flipEnd)) {
    const flipped = flipEnd - extent;
    if (flipped >= min && flipped <= max) return { at: flipped, placement: "flipped" };
  }
  return { at: Math.min(Math.max(preferred, min), max), placement: "clamped" };
}

/** Frame insets as given when every side is a finite number, else none (all zero). */
function usableFrame(frame: PopoverFrameInsets | undefined): PopoverFrameInsets {
  const sides = frame ? [frame.left, frame.top, frame.right, frame.bottom] : [];
  return frame && sides.every(Number.isFinite) ? frame : { left: 0, top: 0, right: 0, bottom: 0 };
}

/**
 * Place a window of content `size` (global logical) for `anchor` with its visible frame (`frame`,
 * see `PopoverFrameInsets`) fully inside `workArea`. With no work area (the anchor is on no known
 * monitor), the preferred position stands: a popover at its anchor beats one on the wrong screen.
 */
export function placePopoverInWorkArea(input: {
  anchor: PopoverPlacementAnchor;
  size: PlacementSize;
  workArea?: PlacementBounds;
  margin?: number;
  frame?: PopoverFrameInsets;
}): PopoverPlacement {
  const { anchor, size, workArea, margin = 0 } = input;
  if (!workArea) return { x: anchor.x, y: anchor.y, horizontal: "preferred", vertical: "preferred" };
  const frame = usableFrame(input.frame);
  const horizontal = placeAxis(
    anchor.x, size.width, anchor.flipX, workArea.left, workArea.right, margin, frame.left, frame.right
  );
  const vertical = placeAxis(
    anchor.y, size.height, anchor.flipY, workArea.top, workArea.bottom, margin, frame.top, frame.bottom
  );
  return { x: horizontal.at, y: vertical.at, horizontal: horizontal.placement, vertical: vertical.placement };
}

/** The point to find the anchor's monitor by: the center of the control when the opener measured
 *  it, else inside the anchor itself when its far edge is known (the preferred top-left may sit
 *  just past a monitor edge when the anchor is at that edge). */
export function popoverAnchorProbe(anchor: PopoverPlacementAnchor): { x: number; y: number } {
  if (finiteBounds(anchor.rect)) return rectCenter(anchor.rect);
  const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value);
  return {
    x: finite(anchor.flipX) ? (anchor.x + anchor.flipX) / 2 : anchor.x,
    y: finite(anchor.flipY) ? (anchor.y + anchor.flipY) / 2 : anchor.y
  };
}

/**
 * Where the popover window goes, from its CSS measurement, the page ratio that measurement was
 * taken at, the platform, the anchor monitor's work area and scale, and the window's own visible
 * frame insets (`frame`, from the native side). Every popover path (the reveal and the refit after
 * a scale or page-ratio change) calls this one function.
 */
export function placePopoverWindow(input: {
  anchor: PopoverPlacementAnchor;
  cssSize: PlacementSize;
  platform: ShortcutPlatform;
  pageRatio: number;
  area?: { workArea: PlacementBounds; scale?: number };
  frame?: PopoverFrameInsets;
}): PopoverPlacement {
  const { anchor, cssSize, platform, pageRatio, area, frame } = input;
  const size = popoverLogicalSize(cssSize, {
    platform, pageRatio, monitorScale: area?.scale, linuxContentScale: anchor.linuxContentScale
  });
  return placePopoverInWorkArea({ anchor, size, workArea: area?.workArea, frame });
}

/**
 * Pure placement for a popover window opened from a control: below the anchor when it fits in the
 * work area, else above it when that fits, else on the roomier side and shifted until it is
 * inside. Horizontally it starts at the anchor's left edge and shifts left or right to stay inside.
 *
 * Everything is in global logical coordinates, `workArea` being the work area of the monitor the
 * anchor is on (not the whole screen: the frame must never sit under the Windows taskbar, the Dock
 * or the menu bar). The result is snapped to that monitor's physical pixel grid (`scale`), rounding
 * inward, so the window's physical frame — which is what the OS actually clips — stays inside too.
 * A popover larger than the work area is pinned to its top-left corner.
 */
export function placeAnchoredPopover(input: {
  anchor: PlacementBounds;
  size: PlacementSize;
  workArea: PlacementBounds;
  scale?: number;
  gap?: number;
}): AnchoredPopoverPlacement {
  const { anchor, size, workArea } = input;
  const gap = input.gap ?? POPOVER_ANCHOR_GAP;
  const scale = input.scale !== undefined && Number.isFinite(input.scale) && input.scale > 0 ? input.scale : 1;
  const px = (value: number) => Math.round(value * scale);
  // `+ 0` turns the -0 that Math.ceil gives for a value just under zero into 0.
  const areaLeft = Math.ceil(workArea.left * scale - EPSILON) + 0;
  const areaTop = Math.ceil(workArea.top * scale - EPSILON) + 0;
  const areaRight = Math.floor(workArea.right * scale + EPSILON);
  const areaBottom = Math.floor(workArea.bottom * scale + EPSILON);
  const width = Math.ceil(Math.max(0, size.width) * scale - EPSILON);
  const height = Math.ceil(Math.max(0, size.height) * scale - EPSILON);

  const belowTop = px(anchor.bottom + gap);
  const aboveBottom = px(anchor.top - gap);
  const aboveTop = aboveBottom - height;
  let side: AnchoredPopoverPlacement["side"];
  let y: number;
  if (belowTop + height <= areaBottom) {
    side = "below";
    y = belowTop;
  } else if (aboveTop >= areaTop) {
    side = "above";
    y = aboveTop;
  } else {
    // Neither side fits whole: take the one with more room, then shift it inside below.
    side = areaBottom - belowTop >= aboveBottom - areaTop ? "below" : "above";
    y = side === "below" ? belowTop : aboveTop;
  }
  y = Math.max(areaTop, Math.min(y, areaBottom - height));
  const x = Math.max(areaLeft, Math.min(px(anchor.left), areaRight - width));
  return { x: x / scale, y: y / scale, side };
}

/** The anchor rect a popover payload stands for. Older payloads carry only the below-anchor point
 *  (`y` = anchor bottom + gap); treat those as a zero-height anchor there. */
export function popoverAnchorRect(anchor: { x: number; y: number; rect?: PlacementBounds }): PlacementBounds {
  if (anchor.rect) return anchor.rect;
  const bottom = anchor.y - POPOVER_ANCHOR_GAP;
  return { left: anchor.x, top: bottom, right: anchor.x, bottom };
}

/**
 * Where a popover window of `size` belongs for `anchor`: the work area of the monitor under the
 * anchor's center (`readArea`), then {@link placeAnchoredPopover} on that monitor's pixel grid
 * (its measured scale, else the estimated one). With no work area known, the unclamped
 * below-anchor point — a popover at its control beats one on the wrong screen.
 */
export async function resolveAnchoredPopoverPosition(
  anchor: { x: number; y: number; rect?: PlacementBounds },
  size: PlacementSize,
  readArea: (x: number, y: number) => Promise<PopoverWorkArea | undefined>,
  gap = POPOVER_ANCHOR_GAP
): Promise<{ x: number; y: number }> {
  const rect = popoverAnchorRect(anchor);
  const probe = rectCenter(rect);
  const area = await readArea(probe.x, probe.y).catch(() => undefined);
  if (!area) return { x: anchor.x, y: anchor.y };
  const { x, y } = placeAnchoredPopover({
    anchor: rect, size, workArea: area, scale: area.scale ?? area.estimatedScale, gap
  });
  return { x, y };
}

/**
 * The global-logical anchor for a popover opened from `trigger`, a control measured in the opener's
 * CSS pixels relative to its window origin `origin` (global logical). `factor` converts the
 * opener's CSS pixels to native logical units (`cssToNativeLogicalFactor`): the popover goes
 * `POPOVER_ANCHOR_GAP` CSS pixels below the control, or flips to end that far above it, and the
 * control's own rectangle rides along when all four of its edges are known.
 */
export function popoverScreenAnchor(
  origin: { x: number; y: number },
  trigger: PlacementBounds,
  factor: number
): PopoverPlacementAnchor {
  const x = (css: number) => origin.x + css * factor;
  const y = (css: number) => origin.y + css * factor;
  return {
    x: x(trigger.left),
    y: y(trigger.bottom + POPOVER_ANCHOR_GAP),
    ...(Number.isFinite(trigger.top) ? { flipY: y(trigger.top - POPOVER_ANCHOR_GAP) } : {}),
    ...(finiteBounds(trigger)
      ? { rect: { left: x(trigger.left), top: y(trigger.top), right: x(trigger.right), bottom: y(trigger.bottom) } }
      : {})
  };
}

/**
 * Where a popover opening goes, for its reveal and every refit. Two placement rules share it:
 *
 * - An ordinary control rectangle (the opener measured `rect`; no side-opening `flipX`; no visible
 *   frame insets; and on Windows a page ratio equal to the monitor's measured `scale`, so no Text
 *   size conversion) is placed on the monitor's physical pixel grid, below the control or on its
 *   roomier side ({@link resolveAnchoredPopoverPosition}), with the gap the opener used.
 * - Anything else (a side flip, Windows content scaled by Text size, a framed window, or an anchor
 *   that is only a point and a flip edge) keeps its visible frame inside the work area
 *   ({@link placePopoverWindow}), from the actual CSS size and page ratio. A rectangle anchor
 *   without a flip edge flips to end the same gap above its control.
 *
 * A work area with only an `estimatedScale` (the monitor query missed, `popoverWorkAreaAt`) places
 * only a rectangle anchor; a point or flip anchor then keeps its preferred position, as it does with
 * no work area at all.
 */
export async function placePopoverForOpening(input: {
  anchor: PopoverPlacementAnchor;
  cssSize: PlacementSize;
  platform: ShortcutPlatform;
  pageRatio: number;
  area?: PopoverWorkArea;
}): Promise<{ x: number; y: number }> {
  const { anchor, cssSize, platform, pageRatio } = input;
  const rect = finiteBounds(anchor.rect) ? anchor.rect : undefined;
  const measuredScale = input.area && finitePositive(input.area.scale) ? input.area.scale : undefined;
  // Only the current-window fallback (no measured scale, an `estimatedScale`) counts as no area for
  // an anchor without a rect; an older native side's bounds-only monitor reply still places it.
  const fallback = measuredScale === undefined && input.area?.estimatedScale !== undefined;
  const area = input.area && (rect || !fallback) ? input.area : undefined;
  if (!area) return { x: anchor.x, y: anchor.y };
  const frame = usableFrame(area.frame);
  const framed = [frame.left, frame.top, frame.right, frame.bottom].some(side => side !== 0);
  const sideFlip = anchor.flipX !== undefined && Number.isFinite(anchor.flipX);
  const textScaled = platform === "windows" &&
    (measuredScale === undefined || Math.abs(pageRatio - measuredScale) > EPSILON);
  if (rect && !sideFlip && !framed && !textScaled) {
    const size = popoverLogicalSize(cssSize, {
      platform, pageRatio, monitorScale: measuredScale, linuxContentScale: anchor.linuxContentScale
    });
    return resolveAnchoredPopoverPosition({ ...anchor, rect }, size, async () => area, anchor.y - rect.bottom);
  }
  const flipY = anchor.flipY ?? (rect ? rect.top - (anchor.y - rect.bottom) : undefined);
  const { left, top, right, bottom } = area;
  const { x, y } = placePopoverWindow({
    anchor: flipY === undefined ? anchor : { ...anchor, flipY },
    cssSize, platform, pageRatio,
    area: { workArea: { left, top, right, bottom }, scale: measuredScale },
    frame: area.frame
  });
  return { x, y };
}
