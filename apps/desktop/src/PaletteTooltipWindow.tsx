import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  cssToNativeLogicalFactor,
  currentWindowLogicalPosition,
  drawnWindowLogicalSize,
  listenForPaletteTooltipHide,
  listenForPaletteTooltipShow,
  monitorLogicalWorkAreaAt,
  placePopoverInWorkArea,
  setCurrentWindowLogicalSize,
  type MonitorLogicalBounds,
  type PopoverFrameInsets,
  type PaletteTooltipPayload
} from "./window-manager";

/**
 * The ONE shared floating tooltip window for all native palettes. A palette webview can't paint
 * outside its content-fit window, so its in-DOM tooltip span is hidden there (App.css) and the
 * visible tooltip lives here instead — a tiny always-existing window (pre-built hidden at app
 * setup, click-through via ignoresMouseEvents so the pointer feed's hit test never mistakes it
 * for "cursor left the palette") that any palette positions near its hovered button.
 *
 * Flow: a palette broadcasts show {text, anchor}; this window renders the text, measures itself,
 * sizes + positions the window (centered on the anchor, flipped above when there's no room
 * below), and shows. A hide broadcast (pointer left the button) hides it again.
 */
function hideTooltipWindow(isCurrent: () => boolean) {
  // Through Rust, like show: both sync commands run on the main thread in send order. The JS
  // window API's hide took a separate IPC path that could overtake a just-sent show and leave the
  // tooltip stranded visible (seen on Windows once showing stopped stealing activation).
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => isCurrent() ? invoke("hide_toolset_tooltip_window") : undefined)
    .catch(() => undefined);
}

/**
 * Linux pins and resizes the GtkWindow before placing and mapping it. Windows sizes the tooltip
 * after placing it, using the destination scale. macOS resizes from the webview before showing.
 */
export function paletteTooltipShowArgs(
  position: { x: number; y: number },
  size: { width: number; height: number },
  platform: ShortcutPlatform,
  sourceToolsetId?: string
): { x: number; y: number; width?: number; height?: number; sourceToolsetId?: string } {
  const args = platform === "linux" || platform === "windows"
    ? { x: position.x, y: position.y, width: size.width, height: size.height }
    : { x: position.x, y: position.y };
  // The palette that asked: Rust refuses the reveal when that palette closed or hid while this
  // window was still measuring (a keyboard close sends no hide here), on every platform.
  return sourceToolsetId === undefined ? args : { ...args, sourceToolsetId };
}

function showTooltipWindow(
  args: ReturnType<typeof paletteTooltipShowArgs>,
  isCurrent: () => boolean
) {
  // Rust places (in global logical coordinates, converted with the anchor monitor's scale) and
  // orders the panel front in one call — the same path that displays the palettes. Tauri's JS
  // show() resolved without error here but never actually displayed this focusable(false) panel.
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => isCurrent() ? invoke("show_toolset_tooltip_window", args) : undefined)
    .catch(() => undefined);
}

/**
 * The size the tooltip asks for, in the units its show path takes: device-independent logical
 * pixels on macOS and Linux, Windows' CSS size times its page-to-native `factor`. On Linux at a
 * fractional KDE scale WebKitGTK draws each CSS pixel `linuxContentScale` logical pixels wide (the
 * palette's measured ratio, sent with the show), so the window covers the tooltip as drawn; a window
 * of its CSS size cut the text off at 125% and up.
 */
export function paletteTooltipWindowSize(
  rect: { width: number; height: number },
  platform: ShortcutPlatform,
  { windowsFactor = 1, linuxContentScale }: { windowsFactor?: number; linuxContentScale?: number } = {}
): { width: number; height: number } {
  return platform === "windows"
    ? { width: rect.width * windowsFactor, height: rect.height * windowsFactor }
    : drawnWindowLogicalSize(rect, platform, linuxContentScale);
}

/**
 * Pure placement: center on the anchor, flip above when there's no room below, and keep it
 * inside the work area of the monitor the ANCHOR lives on (global logical coordinates), 4 px
 * from its edges — the popovers' rule (placePopoverInWorkArea). The old clamp used
 * `window.screen` — the display this (hidden, usually primary-screen) window was on — which
 * dragged tooltips for a second-screen palette back to the primary display's edge. With no
 * bounds (anchor on no known monitor), place at the anchor unclamped: a tooltip at the anchor
 * is always better than one on the wrong screen.
 */
export function placePaletteTooltip(input: {
  anchorCenterX: number;
  belowY: number;
  aboveY: number;
  width: number;
  height: number;
  bounds?: MonitorLogicalBounds;
  /** The tooltip window's visible-frame insets (see `PopoverFrameInsets`); none when omitted. */
  frame?: PopoverFrameInsets;
}): { x: number; y: number } {
  const { anchorCenterX, belowY, aboveY, width, height, bounds, frame } = input;
  const { x, y } = placePopoverInWorkArea({
    anchor: { x: anchorCenterX - width / 2, y: belowY, flipY: aboveY },
    size: { width, height },
    workArea: bounds,
    margin: 4,
    frame
  });
  return { x: Math.round(x), y: Math.round(y) };
}

export interface PaletteTooltipWindowProps {
  platform?: ShortcutPlatform;
}

export function PaletteTooltipWindow({
  platform = detectShortcutPlatform()
}: PaletteTooltipWindowProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [payload, setPayload] = useState<PaletteTooltipPayload | undefined>();
  // Bumped SYNCHRONOUSLY by every show/hide broadcast. The layout effect's `cancelled` flag only
  // flips when React commits the new payload — a later scheduler task — so a hide arriving while a
  // show was awaiting its IPC could still be followed by that show, stranding an empty tooltip.
  const generationRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.add("palette-tooltip-window-html");
    document.body.classList.add("palette-tooltip-window-body");
    return () => {
      document.documentElement.classList.remove("palette-tooltip-window-html");
      document.body.classList.remove("palette-tooltip-window-body");
    };
  }, []);

  useEffect(() => {
    let unlistenShow: (() => void) | undefined;
    let unlistenHide: (() => void) | undefined;
    void listenForPaletteTooltipShow((next) => {
      generationRef.current += 1;
      setPayload(next);
    })
      .then((cleanup) => {
        unlistenShow = cleanup;
      })
      .catch(() => undefined);
    void listenForPaletteTooltipHide(() => {
      generationRef.current += 1;
      setPayload(undefined);
      const generation = generationRef.current;
      hideTooltipWindow(() => generationRef.current === generation);
    })
      .then((cleanup) => {
        unlistenHide = cleanup;
      })
      .catch(() => undefined);
    return () => {
      unlistenShow?.();
      unlistenHide?.();
    };
  }, []);

  // Size to the rendered text, position at the anchor, then show. Measured synchronously —
  // useLayoutEffect runs after the DOM mutation and getBoundingClientRect forces layout, and a
  // requestAnimationFrame would NEVER fire here while the window is hidden (no display link), so
  // the popover's measure-on-next-frame pattern would deadlock this window shut.
  useLayoutEffect(() => {
    if (!payload) {
      return;
    }
    const rect = shellRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) {
      return;
    }
    const pageRatio = window.devicePixelRatio;
    const logicalSize = paletteTooltipWindowSize(rect, platform, { linuxContentScale: payload.linuxContentScale });
    let cancelled = false;
    const generation = generationRef.current;
    const superseded = () => cancelled || generationRef.current !== generation;
    void (async () => {
      // Clamp against the monitor that contains the ANCHOR (the hovered button), not
      // whichever display this floating window is currently on — see placePaletteTooltip.
      // Run the query alongside the macOS resize or Windows measurement-scale read. Linux
      // and Windows apply the size in the show command (paletteTooltipShowArgs).
      const anchorProbeY = (payload.aboveY + payload.belowY) / 2;
      const [bounds, measurementWindow] = await Promise.all([
        monitorLogicalWorkAreaAt(payload.anchorCenterX, anchorProbeY, payload.sourceToolsetId),
        platform === "windows"
          ? currentWindowLogicalPosition("outer", { includeScale: true }).catch(() => undefined) : undefined,
        platform === "macos" ? setCurrentWindowLogicalSize(logicalSize) : undefined
      ]);
      // Superseded while awaiting: placing now would drag the (already re-placed, visible) window
      // back to the previous button's anchor, or re-show a tooltip the pointer already left.
      if (superseded()) {
        return;
      }
      const scale = measurementWindow?.scale;
      const factor = scale === undefined ? 1 : cssToNativeLogicalFactor(platform, pageRatio, scale);
      const size = platform === "windows" ? paletteTooltipWindowSize(rect, platform, { windowsFactor: factor }) : logicalSize;
      const position = placePaletteTooltip({
        anchorCenterX: payload.anchorCenterX,
        belowY: payload.belowY,
        aboveY: payload.aboveY,
        ...size,
        bounds,
        frame: measurementWindow?.frame
      });
      showTooltipWindow(
        paletteTooltipShowArgs(position, size, platform, payload.sourceToolsetId),
        () => !superseded()
      );
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [payload, platform]);

  return (
    <div ref={shellRef} className="palette-floating-tooltip" role="tooltip">
      <span>{payload?.title ?? ""}</span>
      {payload?.description ? <span className="tool-tooltip-description">{payload.description}</span> : null}
      {payload?.shortcut ? <span className="tool-tooltip-shortcut">{payload.shortcut}</span> : null}
    </div>
  );
}
