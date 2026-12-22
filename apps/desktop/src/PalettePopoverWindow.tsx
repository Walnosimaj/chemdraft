import { logToolsetPopoverGeometry, perfHook, perfProbe } from "./perf/runtime";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ColorPickerPopoverBody, symbolToolGlyph, toolbarCommandFlyoutGridStyle } from "./ToolPalette";
import { Icon, ToolbarAssetIcon, type IconName } from "./icons";
import { toolbarAsset, type ToolbarAssetName } from "./toolbarAssets";
import { normalizeHexColor, objectCustomColorCommandId, textCustomColorCommandId, objectEffectColorCommandId } from "./commands";
import { installPaletteInputFocus } from "./plugins/pluginPanelInputFocus";
import { installPaletteReturnRelease } from "./paletteReturnRelease";
import { detectDesktopShortcutPlatform } from "./keyboardShortcuts";
import { preventPaletteCommandPointerFocus } from "./paletteCommandPointerFocus";
import { observePaletteHitBoxes } from "./commandHitBoxes";
import { listenCurrentWindowEvent } from "./window-manager/tauriEvents";
import { flyoutToolChoiceClaim } from "./window-manager/toolbarToolChoice";
import {
  acceptFlyoutOpening, closeFlyoutOpening, currentFlyoutOpening, dismissFlyoutOpenings,
  matchesToolsetPopoverOpening, newFlyoutOpeningState, resolveFlyoutOpening, wasFlyoutOpeningDismissed
} from "./window-manager/flyoutOpeningRule";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  isToolsetPopoverVisible,
  listenForToolsetPopoverContent,
  listenForToolsetPopoverClosed,
  notifyToolsetPopoverContentAccepted,
  notifyToolsetPopoverClosed,
  listenForToolsetPopoverDismiss,
  listenForToolsetPopoverRelease,
  listenForToolsetFlyoutKeys,
  notifyToolsetFlyoutClosed,
  listenForBondStereoPopoverActions,
  listenForToolsetTextStyle,
  requestToolsetPopoverContent,
  requestToolsetTextStyle,
  sendPaletteCommand,
  sendPaletteCommandCancel,
  sendPaletteCommandCommit,
  sendPaletteCommandPreview,
  sendBondStereoPopoverAction,
  setCurrentContentWindowSize,
  popoverWorkAreaAt,
  placePopoverForOpening,
  popoverAnchorProbe,
  setCurrentWindowLogicalPosition,
  setCurrentWindowLogicalSize,
  drawnWindowLogicalSize,
  linuxPopoverCssCap,
  setPaletteCommandHitBoxes,
  showCurrentToolsetPopoverWindow,
  toolsetPopoverTimestamp,
  type ToolsetArtPaintTarget,
  type ToolsetArtStylePayload,
  type ToolsetFlyoutCommandOpening,
  type ToolsetFlyoutCommandSnapshot,
  type PopoverWorkArea,
  type ToolsetPopoverAnchor,
  type ToolsetPopoverContent,
  type ToolsetWindowSize
} from "./window-manager";

/**
 * A palette popover rendered in its OWN small floating window so it overflows the little palette
 * and floats over the document — the native way (a webview can't paint outside its window). It's
 * content-agnostic: one window per palette, and its owner (PaletteWindow) pushes what to show —
 * the Art colour picker or a flyout dropdown (shape/align/etc.) — so opening one after the other
 * just swaps the content in place; there's never a stale second window to keep in sync.
 *
 * Dismissal (both kinds): Escape, a click anywhere outside (the dismiss broadcast), or the app
 * deactivating (hidesOnDeactivate). The colour picker deliberately does NOT close on every commit
 * (it commits per RGB/hex keystroke); a flyout closes the moment you pick a command.
 */
function hideNativePopoverWindow(isCurrent: () => boolean) {
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => {
      if (isCurrent()) return getCurrentWindow().hide();
    })
    .catch(() => undefined);
}

const keepBondStereoCommand: ToolsetFlyoutCommandSnapshot = {
  id: "keep", title: "Keep unspecified", enabled: true, active: false
};

function flyoutCommandOpening(toolsetId: string, content: ToolsetPopoverContent): ToolsetFlyoutCommandOpening | undefined {
  if (content.kind !== "flyout" || content.openedAt === undefined) return;
  return { toolsetId, flyoutId: content.flyout.flyoutId, openedAt: content.openedAt, generation: content.generation,
    ...(content.flyout.variant === "bondStereo" ? { bondStereoSessionId: content.flyout.id } : {}) };
}

/** Linux: how many times a cold popover with no content yet asks its palette for it, 600 ms apart. */
const POPOVER_CONTENT_REQUESTS = 3;

function readPopoverPageRatio(): number {
  const ratio = window.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export function PalettePopoverWindow({
  toolsetId = "core.art",
  kind = "artColor",
  prewarm = false,
  platform = detectDesktopShortcutPlatform()
}: {
  toolsetId?: string;
  kind?: string;
  /** Built hidden ahead of use (Rust prewarm_toolset_popover): stay invisible until the palette
   *  pushes real content — never reveal off the initial placeholder state. */
  prewarm?: boolean;
  platform?: ShortcutPlatform;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  // Whether the owning palette has pushed content at least once. A prewarmed window must not reveal
  // (or answer its own mount content-request) before then — its initial state is a placeholder.
  const contentPushedRef = useRef(false);
  const openingsRef = useRef(newFlyoutOpeningState());
  const perfShownRef = useRef<ReturnType<NonNullable<typeof perfProbe>["surfaceStarted"]>>(undefined);
  // Set the moment this popover is dismissed (Escape, click-away, a chosen flyout command) so an
  // in-flight reveal chain cannot show it again after the user has closed it.
  const dismissedRef = useRef(false);
  const keepWindowFocusRef = useRef(false);
  // The main window's active document (`ToolsetTextStylePayload.documentKey`): an open colour chooser closes when
  // it changes (bond-color-chooser-recolors-other-tab).
  const documentKeyRef = useRef<string | undefined>(undefined);
  const hidePopoverWindow = (notify = true) => {
    keepWindowFocusRef.current = false;
    const current = contentRef.current;
    const { openedAt, generation } = current;
    if (notify && openedAt !== undefined) {
      openingsRef.current = closeFlyoutOpening(openingsRef.current, { toolsetId, openedAt, generation });
      void notifyToolsetPopoverClosed(toolsetId, openedAt, generation).catch(() => undefined);
      if (current.kind === "flyout" && current.flyout.variant !== "bondStereo") {
        void notifyToolsetFlyoutClosed({ toolsetId, flyoutId: current.flyout.flyoutId, openedAt, generation,
          ...(generation === undefined ? { exactOpening: true } : {})
        }).catch(() => undefined);
      }
    }
    hideNativePopoverWindow(() => contentRef.current === current);
  };
  const closedBondStereoSessions = useRef(new Set<string>());
  // Where this open's top-left belongs (global logical). Re-asserted after every content-fit
  // resize: macOS resizes are bottom-anchored, so a height change after Rust's set_position
  // would otherwise shove the window down by the delta — the first-open misposition.
  const anchorRef = useRef<ToolsetPopoverAnchor | undefined>(undefined);
  // Bumped by every placement and every new anchor. A placement still awaiting the monitor query
  // when a newer one starts (or a newer anchor arrives) must not write its stale position over the
  // newer popover's.
  const placementRef = useRef(0);
  // The newest resize placement, published under its generation and the content it placed, so a
  // reveal it superseded can wait for it to finish and then show the popover where it put it.
  const resizePlacementRef = useRef<{ generation: number; content: ToolsetPopoverContent; done: Promise<void> } | undefined>(
    undefined
  );
  // The anchor monitor's work area while one query for this anchor and opening is in flight, so the
  // reveal and a resize that supersedes it place against one reply. Dropped once it settles, when a
  // new anchor arrives and on a native scale or page-ratio refit: a later placement asks again.
  const anchorAreaRef = useRef<{
    anchor: ToolsetPopoverAnchor; opening: ToolsetPopoverContent; area: Promise<PopoverWorkArea | undefined>;
  } | undefined>(undefined);
  // The opening a reveal is still sizing and placing, with the shell measurement last placed for it.
  // Before that reveal shows, a Windows resize may place only a changed measurement of it.
  const pendingRevealRef = useRef<{ opening: ToolsetPopoverContent; measurement?: ToolsetWindowSize } | undefined>(
    undefined
  );
  const [content, setContent] = useState<ToolsetPopoverContent>(() =>
    kind === "flyout"
      ? { kind: "flyout", flyout: { flyoutId: "", title: "", commands: [] } }
      : { kind: kind === "textColor" ? "textColor" : "artColor" }
  );
  const [artStyle, setArtStyle] = useState<ToolsetArtStylePayload | undefined>();
  const contentRef = useRef(content);
  const shownContentRef = useRef<ToolsetPopoverContent | undefined>(undefined);
  const windowsSizeWorkRef = useRef(Promise.resolve());
  const scheduleWindowsRefitRef = useRef<() => void>(undefined);
  // macOS and Linux size in logical pixels: whole CSS pixels, or on Linux at a fractional KDE scale
  // the content as WebKitGTK draws it, at the scale the palette measured and sent with the anchor
  // (`linuxContentScale`). The placement uses the same size (popoverLogicalSize).
  const sizeToContent = (
    size: ToolsetWindowSize, pageRatio: number, isCurrent: () => boolean, anchor: ToolsetPopoverAnchor | undefined
  ) => {
    if (platform !== "windows") {
      return setCurrentWindowLogicalSize(drawnWindowLogicalSize(size, platform, anchor?.linuxContentScale));
    }
    // A new reveal must size after any resize already sent for the previous opening.
    const work = windowsSizeWorkRef.current.then(() => {
      if (isCurrent()) return setCurrentContentWindowSize(size, pageRatio);
    });
    windowsSizeWorkRef.current = work.catch(() => undefined);
    return work;
  };
  // The anchor monitor's work area and scale, queried while the window sizes itself, by the owning
  // window's scale (`toolsetId`). The same reply carries this window's visible-frame insets: a
  // Windows window's position includes an invisible resize border, so clamping the content alone
  // left the visible frame past the work area's edge.
  const anchorArea = (anchor: ToolsetPopoverAnchor | undefined, opening: ToolsetPopoverContent) => {
    if (!anchor) return Promise.resolve(undefined);
    const cached = anchorAreaRef.current;
    if (cached?.anchor === anchor && cached.opening === opening) return cached.area;
    const probe = popoverAnchorProbe(anchor);
    const area = popoverWorkAreaAt(probe.x, probe.y, toolsetId).catch(() => undefined);
    const entry = { anchor, opening, area };
    anchorAreaRef.current = entry;
    void area.finally(() => {
      if (anchorAreaRef.current === entry) anchorAreaRef.current = undefined;
    });
    return area;
  };
  // Linux: the anchor's work area, asked once more when a reading fails, so one failed reading
  // neither places the popover blind nor keeps it hidden (it then opens at its anchor).
  const placementArea = (anchor: ToolsetPopoverAnchor | undefined, opening: ToolsetPopoverContent) => {
    const area = anchorArea(anchor, opening);
    if (platform !== "linux" || !anchor) return area;
    return area.then(found => found ?? (contentRef.current === opening && !dismissedRef.current
      ? anchorArea(anchor, opening) : undefined));
  };
  // Linux: one more try of a native size or position write that failed, so the reveal shows a
  // popover sized and placed; it shows either way (never hidden for good). The retry runs only while
  // its opening and placement are still current (`holds`): a superseded write is dropped, not repeated.
  const retryOnLinux = (write: () => Promise<unknown>, holds: () => boolean) => platform === "linux"
    ? write().catch((error: unknown) => holds() ? write() : Promise.reject(error)) : write();
  // Linux at a fractional KDE scale: whether this opening's shell is capped to the work area and
  // scrolls its content inside (linuxPopoverCssCap). Each new content push clears it.
  const workAreaCapRef = useRef(false);
  const clearWorkAreaCap = () => {
    const shell = shellRef.current;
    if (!workAreaCapRef.current || !shell) return;
    workAreaCapRef.current = false;
    for (const property of ["maxWidth", "maxHeight", "overflowX", "overflowY"] as const) shell.style[property] = "";
  };
  // The CSS size a popover's window is given: its measurement, capped on Linux at a fractional
  // scale to what fits the anchor's work area, the rest scrolling inside the shell. A cap only
  // grows within an opening: the capped shell measures no more than the cap, which must not lift it.
  // Only Linux at a fractional scale waits for the work area before sizing; every other path sizes at
  // once, as before. A reply that arrives once its opening or placement is no longer current
  // (`holds`) changes no style and gives no size (undefined): a newer opening owns the shell now.
  const capsToWorkArea = (anchor: ToolsetPopoverAnchor | undefined): anchor is ToolsetPopoverAnchor =>
    platform === "linux" && anchor?.linuxContentScale !== undefined;
  const fitToWorkArea = async (
    size: ToolsetWindowSize, anchor: ToolsetPopoverAnchor, area: Promise<PopoverWorkArea | undefined>,
    holds: () => boolean
  ): Promise<ToolsetWindowSize | undefined> => {
    const cap = linuxPopoverCssCap(await area, platform, anchor.linuxContentScale);
    if (!holds()) return undefined;
    const shell = shellRef.current;
    if (!cap) return size;
    if (shell && size.width > cap.width) {
      workAreaCapRef.current = true;
      shell.style.maxWidth = `${cap.width}px`;
      shell.style.overflowX = "auto";
    }
    if (shell && size.height > cap.height) {
      workAreaCapRef.current = true;
      shell.style.maxHeight = `${cap.height}px`;
      shell.style.overflowY = "auto";
    }
    return { width: Math.min(size.width, cap.width), height: Math.min(size.height, cap.height) };
  };
  // Every popover path places its sized window with one rule (placePopoverForOpening): under (or
  // beside) the anchor, flipped above when it would cross the work area's bottom and fits there,
  // else kept inside it with its VISIBLE frame; never under the taskbar, the Dock or the menu bar.
  const popoverPosition = (
    anchor: ToolsetPopoverAnchor, cssSize: ToolsetWindowSize, pageRatio: number, area: PopoverWorkArea | undefined
  ) => placePopoverForOpening({ anchor, cssSize, platform, pageRatio, area });
  const pendingChoiceRef = useRef<ToolsetPopoverContent | undefined>(undefined);
  const [highlightedCommandId, setHighlightedCommandId] = useState<string>();
  const highlightedCommandRef = useRef<string | undefined>(undefined);
  const resetScroll = (phase: "reveal" | "release" | "guard" = "guard") => {
    const reset = () => {
      // A reused WKWebView can retain scrolling from layout at its previous, smaller size. A shell
      // capped to the work area (workAreaCapRef) is the user's to scroll: only a reveal resets it.
      const keepShell = workAreaCapRef.current && phase !== "reveal";
      for (const element of [document.scrollingElement, document.documentElement, document.body,
        document.getElementById("root"), keepShell ? undefined : shellRef.current, shellRef.current?.firstElementChild]) {
        if (element) { element.scrollTop = 0; element.scrollLeft = 0; }
      }
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    };
    if (contentRef.current.kind === "flyout" && shellRef.current) {
      // Sample every repair, including capture-phase scroll events, before it clears offsets.
      logToolsetPopoverGeometry(phase, shellRef.current, reset);
    } else reset();
  };
  useLayoutEffect(() => {
    // A new opening measures its content whole again.
    clearWorkAreaCap();
    resetScroll();
  }, [content]);
  const notifyBondStereoClose = (current = contentRef.current) => {
    if (current.kind === "flyout" && current.flyout.variant === "bondStereo" && current.flyout.id) {
      void sendBondStereoPopoverAction({ sessionId: current.flyout.id, action: "close" }).catch(() => undefined);
    }
  };
  const [artStyleTarget, setArtStyleTarget] = useState<ToolsetArtPaintTarget>("fill");
  const [fallbackColor, setFallbackColor] = useState<string | undefined>();
  const [colorContextKey, setColorContextKey] = useState<string | undefined>();
  const [draft, setDraft] = useState<string | undefined>();

  const effectiveTarget: ToolsetArtPaintTarget = artStyle?.activePaintTarget ?? artStyleTarget ?? "fill";
  const effectKind = content.kind === "artColor" ? content.effectKind : undefined;
  const activeColor = effectKind ? artStyle?.effectControls[effectKind]?.color.value ?? "#52616b" : effectiveTarget === "fill"
    ? artStyle?.values.fillColor.value
    : artStyle?.values.strokeColor.value;
  const currentColor = normalizeHexColor(content.kind === "textColor" ? fallbackColor : activeColor ?? fallbackColor) ?? "#111111";
  const value = draft ?? currentColor;

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const uninstallLease = installPaletteInputFocus(shell, platform, undefined, () => keepWindowFocusRef.current);
    // Return in the colour picker's HEX or channel field commits, then hands the keyboard back.
    const uninstallReturnRelease = installPaletteReturnRelease(shell);
    return () => {
      uninstallReturnRelease();
      uninstallLease();
    };
  }, [platform]);

  useEffect(() => {
    const shell = shellRef.current;
    if (platform !== "windows" || !shell) return;
    return observePaletteHitBoxes(shell, setPaletteCommandHitBoxes, refresh =>
      listenCurrentWindowEvent("chemdraft://palette-command-hit-boxes-refresh", refresh));
  }, [platform, toolsetId]);

  useEffect(() => () => {
    if (platform === "windows") void setPaletteCommandHitBoxes([], []).catch(() => undefined);
  }, [platform]);

  useEffect(() => {
    document.documentElement.classList.add("palette-popover-window-html");
    document.body.classList.add("palette-popover-window-body");
    // overflow:hidden prevents user scrolling; this also catches browser focus/scroll anchoring.
    // The user's own scrolling of a shell capped to the work area is left alone.
    const guardScroll = (event?: Event) => {
      if (workAreaCapRef.current && event?.target === shellRef.current) return;
      resetScroll();
    };
    document.addEventListener("scroll", guardScroll, true);
    window.addEventListener("scroll", guardScroll);
    document.addEventListener("focusin", guardScroll);
    return () => {
      document.removeEventListener("scroll", guardScroll, true);
      window.removeEventListener("scroll", guardScroll);
      document.removeEventListener("focusin", guardScroll);
      document.documentElement.classList.remove("palette-popover-window-html");
      document.body.classList.remove("palette-popover-window-body");
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    // The opening press is captured by the OWNER window, not this separate webview.
    const afterRelease = (payload?: { toolsetId: string; releasedAt: number }) => {
      if (payload && (payload.toolsetId !== toolsetId || payload.releasedAt < (contentRef.current.openedAt ?? 0))) return;
      window.setTimeout(() => {
        if (disposed || dismissedRef.current) return;
        resetScroll("release");
      }, 0);
    };
    const localRelease = () => afterRelease();
    window.addEventListener("pointerup", localRelease, true);
    void listenForToolsetPopoverRelease(afterRelease).then(stop => {
      if (disposed) stop(); else unlisten = stop;
    }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); window.removeEventListener("pointerup", localRelease, true); };
  }, [toolsetId]);

  // The owning palette pushes what this window should show. Request it on mount too — an open may
  // have emitted before this window finished subscribing (a cold first open, or a press landing
  // while a prewarmed webview was still loading). The palette only answers once a real open has
  // happened, so a prewarmed window that nothing opened stays silent and hidden.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetPopoverContent((payload) => {
      if (payload.toolsetId !== toolsetId) {
        return;
      }
      const previous = openingsRef.current;
      const opening = resolveFlyoutOpening(previous, payload, toolsetPopoverTimestamp());
      const accepted = { ...opening, toolsetId,
        flyoutId: payload.kind === "flyout" && payload.flyout.variant !== "bondStereo" ? payload.flyout.flyoutId : undefined
      };
      const nextOpenings = acceptFlyoutOpening(previous, accepted);
      if (nextOpenings === previous) {
        if (wasFlyoutOpeningDismissed(previous, opening.openedAt)) notifyBondStereoClose(payload);
        const current = currentFlyoutOpening(previous, toolsetId);
        if (current && matchesToolsetPopoverOpening(current, opening)) {
          // A router that missed the first acceptance can catch up on a replay.
          if (!dismissedRef.current && shownContentRef.current === contentRef.current) {
            void notifyToolsetPopoverContentAccepted(current).catch(() => undefined);
          }
        } else if (payload.openedAt !== undefined) {
          // A router that missed the close or replacement may still be waiting.
          void notifyToolsetPopoverClosed(toolsetId, opening.openedAt, opening.generation).catch(() => undefined);
        }
        return;
      }
      if (payload.kind === "flyout" && payload.flyout.variant === "bondStereo" && payload.flyout.id) {
        if (closedBondStereoSessions.current.has(payload.flyout.id)) return;
        const current = contentRef.current;
        // Startup replay and the owner's push can both arrive. Replaying a session
        // must not restore focus or resurrect a popover after an action/dismissal.
        if (current.kind === "flyout" && current.flyout.id === payload.flyout.id) return;
      }
      openingsRef.current = nextOpenings;
      if (perfShownRef.current) perfHook(() => perfProbe?.surfaceShown(perfShownRef.current, "no-op"));
      perfShownRef.current = perfHook(() => perfProbe?.surfaceStarted("palette-popover", undefined, payload.kind === "flyout" ? payload.flyout.flyoutId : payload.kind));
      // A fresh push is a fresh open — it may follow a dismissal.
      contentPushedRef.current = true;
      highlightedCommandRef.current = platform === "windows" && payload.kind === "flyout" &&
        payload.flyout.variant === "bondStereo" && payload.flyout.keyboardOpen
        ? payload.flyout.commands.find(command => command.enabled)?.id ?? "keep" : undefined;
      setHighlightedCommandId(highlightedCommandRef.current);
      dismissedRef.current = false;
      if (payload.anchor && typeof payload.anchor.x === "number" && typeof payload.anchor.y === "number") {
        anchorRef.current = payload.anchor;
        anchorAreaRef.current = undefined;
        ++placementRef.current;
      }
      if (payload.kind === "textColor" || payload.kind === "artColor") setDraft(undefined);
      const next: ToolsetPopoverContent = { ...payload, ...opening,
        ...(payload.kind === "artColor" || payload.kind === "textColor" ? {
          effectKind: payload.kind === "artColor" &&
            (payload.effectKind === "glow" || payload.effectKind === "shadow" || payload.effectKind === "sketch")
            ? payload.effectKind : undefined
        } : {}) };
      contentRef.current = next;
      setContent(next);
    })
      .then((cleanup) => {
        unlisten = cleanup;
        void requestToolsetPopoverContent(toolsetId).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, [toolsetId, platform]);

  // The owner can close an opening while its content is still in transit.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForToolsetPopoverClosed(payload => {
      if (disposed || payload.toolsetId !== toolsetId) return;
      const wasOpen = currentFlyoutOpening(openingsRef.current, toolsetId);
      openingsRef.current = closeFlyoutOpening(openingsRef.current, payload);
      if (wasOpen && !currentFlyoutOpening(openingsRef.current, toolsetId)) {
        dismissedRef.current = true;
        hidePopoverWindow(false);
      }
    }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [toolsetId]);

  // Follow the shared broadcast so the colour picker always opens on the current object's colour.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetTextStyle((payload) => {
      const previousDocumentKey = documentKeyRef.current;
      documentKeyRef.current = payload.documentKey;
      // Another active document (a tab switch, New, Open, a closed tab): an open colour chooser closes without
      // committing (owner decision, 1.2.6). The main window already rolled its preview back; nothing is sent.
      const kind = contentRef.current.kind;
      if (previousDocumentKey !== undefined && previousDocumentKey !== payload.documentKey &&
          (kind === "artColor" || kind === "textColor") && contentPushedRef.current && !dismissedRef.current) {
        dismissedRef.current = true;
        hidePopoverWindow();
      }
      setArtStyle(payload.currentArtStyle);
      setColorContextKey(payload.colorContextKey);
      setArtStyleTarget(payload.currentArtStyle?.activePaintTarget ?? payload.currentArtStyleTarget ?? "fill");
      setFallbackColor(payload.currentTextStyle?.color);
    })
      .then((cleanup) => {
        unlisten = cleanup;
        void requestToolsetTextStyle().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  // Once the live colour arrives (or changes because the selection changed), drop any stale local
  // draft — the picker should reflect whatever the current object actually is.
  useEffect(() => {
    setDraft(undefined);
  }, [currentColor, colorContextKey]);

  // Fit the window to whatever content it's showing, in both dimensions. Every resize
  // re-asserts the anchored position: a bottom-anchored macOS resize moves the top-left,
  // so size and position travel as a pair.
  useEffect(() => {
    const shell = shellRef.current;
    let disposed = false;
    const applySize = () => {
      const opening = contentRef.current;
      // Windows sizes in device pixels, serialized with the reveal's own resize: a prewarmed
      // placeholder never sizes the window, and before the reveal shows only a changed measurement
      // of the opening it is revealing may (an unchanged one leaves the observer idle).
      const isCurrent = () => !disposed && !dismissedRef.current && contentRef.current === opening &&
        (platform !== "windows" || shownContentRef.current === opening || pendingRevealRef.current?.opening === opening);
      if (!isCurrent()) return;
      const rect = shell?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) {
        return;
      }
      const size = { width: rect.width, height: rect.height };
      const reveal = pendingRevealRef.current;
      if (platform === "windows" && shownContentRef.current !== opening && reveal) {
        if (reveal.measurement?.width === size.width && reveal.measurement.height === size.height) return;
        reveal.measurement = size;
      }
      const pageRatio = readPopoverPageRatio();
      const anchor = anchorRef.current;
      const area = placementArea(anchor, opening);
      const placement = ++placementRef.current;
      const holdsPlacement = () => isCurrent() && placement === placementRef.current;
      const done = (async () => {
        let fitted = size;
        if (capsToWorkArea(anchor)) {
          const capped = await fitToWorkArea(size, anchor, area, holdsPlacement);
          if (!capped || !holdsPlacement()) return;
          fitted = capped;
        }
        await retryOnLinux(() => sizeToContent(fitted, pageRatio, isCurrent, anchor), holdsPlacement);
        if (!anchor || !holdsPlacement()) return;
        const placed = await area;
        if (!holdsPlacement()) return;
        const position = await popoverPosition(anchor, fitted, pageRatio, placed);
        if (holdsPlacement()) await retryOnLinux(() => setCurrentWindowLogicalPosition(position, toolsetId), holdsPlacement);
      })().catch(() => undefined).finally(() => { if (isCurrent()) resetScroll(); });
      // Published at once: a reveal this placement superseded waits for it before showing.
      resizePlacementRef.current = { generation: placement, content: opening, done };
    };

    applySize();
    const observer = shell && typeof ResizeObserver !== "undefined" ? new ResizeObserver(applySize) : undefined;
    if (shell) observer?.observe(shell);
    let frame: number | undefined;
    let scheduledOpening: ToolsetPopoverContent;
    const scheduleRefit = () => {
      if (disposed) return;
      // A new native scale or page ratio can mean another monitor: the refit reads its area afresh.
      anchorAreaRef.current = undefined;
      scheduledOpening = contentRef.current;
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        if (contentRef.current === scheduledOpening) applySize();
      });
    };
    let resolution: MediaQueryList | undefined;
    let watchedRatio: number | undefined;
    const watchResolution = (ratio: number) => {
      if (ratio === watchedRatio) return;
      resolution?.removeEventListener("change", onResolutionChange);
      watchedRatio = ratio;
      resolution = window.matchMedia?.(`(resolution: ${ratio}dppx)`);
      resolution?.addEventListener("change", onResolutionChange);
    };
    const onResolutionChange = () => {
      const ratio = readPopoverPageRatio();
      if (ratio === watchedRatio) return;
      watchResolution(ratio);
      scheduleRefit();
    };
    let unlistenScale: (() => void) | undefined;
    if (platform === "windows") {
      scheduleWindowsRefitRef.current = scheduleRefit;
      watchResolution(readPopoverPageRatio());
      window.addEventListener("resize", onResolutionChange);
      void listenCurrentWindowEvent("tauri://scale-change", () => {
        watchResolution(readPopoverPageRatio());
        scheduleRefit();
      }).then(stop => {
        if (disposed) stop(); else unlistenScale = stop;
      }).catch(() => undefined);
    }
    return () => {
      disposed = true;
      observer?.disconnect();
      scheduleWindowsRefitRef.current = undefined;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      resolution?.removeEventListener("change", onResolutionChange);
      window.removeEventListener("resize", onResolutionChange);
      unlistenScale?.();
    };
  }, [platform]);

  // Reveal the window once the requested content is committed and measured. This runs on EVERY
  // content push, not once: Rust never shows a reused window (that would flash whatever it painted
  // last), so each open — cold, warm, or after a dismissal — is revealed here, already-correct.
  // The color picker is ready immediately; a flyout is ready when its commands arrive. A prewarmed
  // window sits on placeholder state until the first push, and must not reveal before it.
  //
  // Deliberately NOT deferred to requestAnimationFrame: a hidden webview that has idled long enough
  // (a prewarmed or previously dismissed popover) has rAF suspended, and it only resumes once the
  // window is shown — gating show() on rAF deadlocks into a popover that never appears. Layout still
  // runs while hidden, so measuring synchronously after the React commit is safe; the ResizeObserver
  // effect above keeps the size pixel-perfect once painting resumes.
  useEffect(() => {
    const ready = content.kind !== "flyout" || content.flyout.commands.length > 0;
    if (!ready && perfShownRef.current) {
      perfHook(() => perfProbe?.surfaceShown(perfShownRef.current, "no-op"));
      perfShownRef.current = undefined;
    }
    if (!ready && content.openedAt !== undefined && contentRef.current === content && !dismissedRef.current) {
      dismissedRef.current = true;
      hidePopoverWindow();
    }
    // Linux: never the placeholder a cold window mounts with, which has no anchor and no drawn scale
    // (Art's picker opened before its prewarm finished showed 310 x 220 unplaced, then resized to
    // 465 x 330 at 150%). Only content the palette pushed is revealed (every palette and document
    // push carries its anchor and drawn scale), and only once sized and placed below; the push or
    // its replay arrives on its own (and see the timeout below). A push without an anchor, which no
    // opener sends, still shows where the native side put it rather than staying hidden for good.
    if (!ready || ((prewarm || platform === "linux") && !contentPushedRef.current)) {
      return;
    }
    // One-frame background scrub before the reveal: a reused hidden webview can come back
    // with stale pixels of its previous content composited under the new (the same WKWebView
    // under-invalidation family as the canvas chrome ghosts). Flipping the background forces
    // a full repaint of this small window. setTimeout, not requestAnimationFrame — rAF is
    // suspended while the window is hidden (see the reveal comment above).
    document.body.style.backgroundColor = "#fffefe";
    const scrubTimer = window.setTimeout(() => {
      document.body.style.backgroundColor = "";
    }, 30);
    // Size, THEN position, THEN show — the tooltip window's proven order. Positioning before
    // the content-fit resize let the bottom-anchored resize drag the top edge down by the
    // height delta, which is exactly where the first open used to land.
    const rect = shellRef.current?.getBoundingClientRect();
    const pageRatio = readPopoverPageRatio();
    const anchor = anchorRef.current;
    // A dismissal (or a newer content push) during this awaited chain must stop it: the trailing
    // show() would otherwise resurrect a popover the user just clicked away from, and a superseded
    // chain's position write would move the visible window back to the old anchor.
    let cancelled = false;
    const isCurrent = () => !cancelled && !dismissedRef.current && contentRef.current === content;
    const perfShown = perfShownRef.current;
    // This reveal places the popover itself; resize placements still in flight are superseded.
    // A resize placement of this same opening that starts later supersedes the reveal in turn: it
    // measured the newer size, so the reveal must not write its older position over it.
    let generation = ++placementRef.current;
    const placing = () => isCurrent() && generation === placementRef.current;
    // Once superseded, wait for the newest placement of this opening to finish (each one that
    // supersedes it in turn), so the popover shows where the winner put it. A dismissal, a newer
    // opening or a placement of other content ends the reveal instead.
    const holdsNewestPlacement = async () => {
      while (isCurrent() && generation !== placementRef.current) {
        const pending = resizePlacementRef.current;
        if (!pending || pending.content !== content || pending.generation !== placementRef.current) return false;
        await pending.done;
        generation = pending.generation;
      }
      return isCurrent();
    };
    const size = rect && rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height } : undefined;
    const reveal = { opening: content, measurement: size };
    pendingRevealRef.current = reveal;
    const endReveal = () => {
      if (pendingRevealRef.current === reveal) pendingRevealRef.current = undefined;
    };
    const area = placementArea(anchor, content);
    void (async () => {
      // A capped size waits for the work area; a reply that comes once this reveal no longer holds
      // its opening and placement sizes nothing (fitToWorkArea gives undefined).
      const fitted = size !== undefined && capsToWorkArea(anchor) ? await fitToWorkArea(size, anchor, area, placing) : size;
      // fitToWorkArea checked its holds before returning, but this continuation resumes a tick later:
      // check again right before the first native size write.
      if (fitted && placing()) {
        await retryOnLinux(() => sizeToContent(fitted, pageRatio, isCurrent, anchor), placing).catch(() => undefined);
      }
      if (anchor && placing()) {
        const placed = await area;
        if (placing()) {
          // Without a measurement yet, the viewport stands in for the content.
          const cssSize = fitted ?? { width: window.innerWidth, height: window.innerHeight };
          const position = await popoverPosition(anchor, cssSize, pageRatio, placed)
            .catch(() => ({ x: anchor.x, y: anchor.y }));
          if (placing()) {
            await retryOnLinux(() => setCurrentWindowLogicalPosition(position, toolsetId), placing).catch(() => undefined);
          }
        }
      }
      // holdsNewestPlacement answers inside an async helper and this continuation resumes a tick
      // later, so a dismissal, a newer opening or another resize of this opening may have run in
      // between. The last check is this synchronous one, with no await before the show call; a
      // newer placement of this opening that took over is waited for in turn.
      let holds = await holdsNewestPlacement();
      while (holds && !placing()) holds = await holdsNewestPlacement();
      if (!holds) {
        perfHook(() => perfProbe?.surfaceShown(perfShown, "no-op"));
        return;
      }
      resetScroll();
      try {
        // Windows E/Z keys stay in the document; macOS retains its native focus.
        const preserveFocus = content.kind === "flyout" &&
          (platform === "windows" || !(content.flyout.variant === "bondStereo" && content.flyout.keyboardOpen));
        keepWindowFocusRef.current = platform !== "windows" && toolsetId === "core.bondStereo" && content.kind === "flyout" &&
          content.flyout.variant === "bondStereo" && !!content.flyout.keyboardOpen;
        const focusMode = preserveFocus ? "preserve" : "focus";
        const flyoutOpening = flyoutCommandOpening(toolsetId, content);
        const shown = await (flyoutOpening ? showCurrentToolsetPopoverWindow(focusMode, content.kind, flyoutOpening)
          : showCurrentToolsetPopoverWindow(focusMode, content.kind));
        if (!shown) throw new Error("Native toolset popover remained hidden");
        resetScroll("reveal");
        if (cancelled || dismissedRef.current || contentRef.current !== content) {
          // An older reveal may complete after a fresh open. Only hide the content
          // this chain belongs to; the new session owns the reused window now.
          if (contentRef.current === content) hidePopoverWindow();
          return;
        }
        shownContentRef.current = content;
        endReveal();
        if (platform === "windows" && pageRatio !== readPopoverPageRatio()) scheduleWindowsRefitRef.current?.();
        const opening = currentFlyoutOpening(openingsRef.current, toolsetId);
        if (opening && matchesToolsetPopoverOpening(opening, content)) {
          void notifyToolsetPopoverContentAccepted(opening).catch(() => undefined);
        }
        if (platform !== "windows" && content.kind === "flyout" && content.flyout.variant === "bondStereo" && content.flyout.keyboardOpen && !cancelled && !dismissedRef.current) {
          const [{ getCurrentWindow }, { getCurrentWebview }] = await Promise.all([
            import("@tauri-apps/api/window"), import("@tauri-apps/api/webview")
          ]);
          if (!cancelled && !dismissedRef.current) {
            await getCurrentWindow().setFocus();
            if (cancelled || dismissedRef.current) return;
            await getCurrentWebview().setFocus();
            if (cancelled || dismissedRef.current) return;
            shellRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
          }
        }
        perfHook(() => perfProbe?.surfaceShown(perfShown, "popover-shown"));
        if (perfShownRef.current === perfShown) perfShownRef.current = undefined;
      } catch (error) {
        console.warn("Toolset popover reveal failed", error);
        // A failed nonactivating reveal must release the document's E/Z session,
        // without hiding or closing a newer session that reused this window.
        if (contentRef.current === content) {
          dismissedRef.current = true;
          notifyBondStereoClose();
          hidePopoverWindow();
        }
        perfHook(() => perfProbe?.surfaceShown(perfShown, "failed"));
        if (perfShownRef.current === perfShown) perfShownRef.current = undefined;
      }
    })();
    return () => {
      cancelled = true;
      endReveal();
      if (shownContentRef.current === content) shownContentRef.current = undefined;
      keepWindowFocusRef.current = false;
      perfHook(() => perfProbe?.surfaceShown(perfShown, "no-op"));
      window.clearTimeout(scrubTimer);
      document.body.style.backgroundColor = "";
    };
  }, [content, prewarm, toolsetId, platform]);

  // Safety net for a cold user-initiated open: if content never arrives (e.g. the owning palette went
  // away mid-open), show anyway so the window can't get stuck invisible. Prewarmed windows are the
  // opposite case — hidden is their correct resting state, so they get no net.
  // Linux shows only pushed content, sized and placed (see the reveal), never this placeholder: the
  // net asks the palette to send its opening again instead, a bounded number of times.
  useEffect(() => {
    if (prewarm || toolsetId === "core.bondStereo") {
      return undefined;
    }
    let requests = 0;
    let fallback: number;
    const check = () => {
      if (contentPushedRef.current || dismissedRef.current) {
        return;
      }
      if (platform === "linux") {
        void requestToolsetPopoverContent(toolsetId).catch(() => undefined);
        if (++requests < POPOVER_CONTENT_REQUESTS) fallback = window.setTimeout(check, 600);
        return;
      }
      resetScroll();
      void showCurrentToolsetPopoverWindow(contentRef.current.kind === "flyout" ? "preserve" : "focus",
        contentRef.current.kind).then(shown => { if (shown) resetScroll("reveal"); }).catch(() => undefined);
    };
    fallback = window.setTimeout(check, 600);
    return () => window.clearTimeout(fallback);
  }, [prewarm, toolsetId, platform]);

  // Linux: keyboard navigation keeps the highlighted choice in view in a shell capped to the work area.
  useEffect(() => {
    const shell = shellRef.current;
    if (!workAreaCapRef.current || !shell) return;
    const item = shell.querySelector<HTMLElement>('[data-keyboard-highlighted="true"]');
    if (!item) return;
    const box = shell.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    if (itemBox.top < box.top) shell.scrollTop -= box.top - itemBox.top;
    else if (itemBox.bottom > box.bottom) shell.scrollTop += itemBox.bottom - box.bottom;
    if (itemBox.left < box.left) shell.scrollLeft -= box.left - itemBox.left;
    else if (itemBox.right > box.right) shell.scrollLeft += itemBox.right - box.right;
  }, [highlightedCommandId]);

  // A cancel names the document the chooser was showing, as its previews and commits do, so a late one never
  // cancels another document's own preview (palette-value-applies-to-other-tab).
  const cancelColorPreview = () => {
    const documentKey = documentKeyRef.current;
    void (documentKey !== undefined
      ? sendPaletteCommandCancel("palette.preview.cancel", { documentKey })
      : sendPaletteCommandCancel("palette.preview.cancel")).catch(() => undefined);
  };

  // Escape dismisses (and cancels any in-flight colour preview).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || dismissedRef.current || event.isComposing) {
        return;
      }
      event.preventDefault();
      dismissedRef.current = true;
      notifyBondStereoClose();
      if (contentRef.current.kind !== "textColor") cancelColorPreview();
      hidePopoverWindow();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The owner also cancels pending/cold opens. Remember closure before a delayed
  // snapshot arrives, so it cannot reveal a window the document already dismissed.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForBondStereoPopoverActions(payload => {
      if (payload.action !== "close") return;
      closedBondStereoSessions.current.add(payload.sessionId);
      if (closedBondStereoSessions.current.size > 128) {
        closedBondStereoSessions.current.delete(closedBondStereoSessions.current.values().next().value!);
      }
      const current = contentRef.current;
      if (current.kind === "flyout" && current.flyout.variant === "bondStereo" && current.flyout.id === payload.sessionId) {
        dismissedRef.current = true;
        hidePopoverWindow();
      }
    }).then(cleanup => { if (disposed) cleanup(); else unlisten = cleanup; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  // Click-away dismissal: the document window and palettes broadcast a dismiss on any pointer-down
  // that isn't this popover. Hide on that signal, so a popover persists only while you use it.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetPopoverDismiss(payload => {
      if (payload?.openings && !payload.openings.some(opening => opening.toolsetId === toolsetId)) return;
      const wasOpen = currentFlyoutOpening(openingsRef.current, toolsetId);
      openingsRef.current = dismissFlyoutOpenings(openingsRef.current, payload);
      if (currentFlyoutOpening(openingsRef.current, toolsetId) || (!wasOpen && contentPushedRef.current)) return;
      const cancelPreview = payload?.reason === "escape" && contentPushedRef.current && !dismissedRef.current;
      dismissedRef.current = true;
      notifyBondStereoClose();
      if (cancelPreview && contentRef.current.kind !== "textColor") cancelColorPreview();
      hidePopoverWindow();
    })
      .then((cleanup) => {
        unlisten = cleanup;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, [toolsetId]);

  // Both refuse once the popover is dismissed: hiding it blurs whichever field had focus, and a blur
  // that settles a half-typed value would otherwise apply a colour the user just walked away from.
  // Both carry the document the chooser was showing, so a value settled just as another document becomes
  // active is dropped by the main window instead of landing there (palette-value-applies-to-other-tab).
  const forDocument = () => documentKeyRef.current !== undefined ? { documentKey: documentKeyRef.current } : undefined;
  const applyTextColor = (color: string) => {
    const normalized = normalizeHexColor(color);
    if (!normalized || dismissedRef.current) return;
    setDraft(normalized);
    void sendPaletteCommand(textCustomColorCommandId(normalized), { preserveInputFocus: true, ...forDocument() })
      .catch(() => undefined);
  };

  const previewColor = (color: string) => {
    const normalized = normalizeHexColor(color);
    if (!normalized || dismissedRef.current) {
      return;
    }
    setDraft(normalized);
    const previewId = effectKind ? objectEffectColorCommandId(effectKind, normalized) : objectCustomColorCommandId(normalized);
    const target = forDocument();
    void (target ? sendPaletteCommandPreview(previewId, target) : sendPaletteCommandPreview(previewId)).catch(() => undefined);
  };

  const commitColor = (color: string) => {
    const normalized = normalizeHexColor(color);
    if (!normalized || dismissedRef.current) {
      return;
    }
    setDraft(normalized);
    const commandId = effectKind ? objectEffectColorCommandId(effectKind, normalized) : objectCustomColorCommandId(normalized);
    const target = forDocument();
    void (target ? sendPaletteCommandCommit(commandId, target) : sendPaletteCommandCommit(commandId)).catch(() => undefined);
  };

  const chooseFlyoutCommand = async (command: ToolsetFlyoutCommandSnapshot) => {
    const current = contentRef.current;
    const canChoose = () => !dismissedRef.current && contentRef.current === current && shownContentRef.current === current;
    if (!command.enabled || current.kind !== "flyout" || pendingChoiceRef.current === current || !canChoose()) return;
    const opening = flyoutCommandOpening(toolsetId, current);
    if (!opening) return;

    // The OS can hide this window after the owner forwards a key, without a close event.
    pendingChoiceRef.current = current;
    const visible = await isToolsetPopoverVisible(toolsetId).catch(() => false);
    if (pendingChoiceRef.current === current) pendingChoiceRef.current = undefined;
    if (!visible || !canChoose()) return;

    dismissedRef.current = true;
    // Native dispatch must check the sending window before this choice hides it.
    try {
      if (current.flyout.variant === "bondStereo") {
        const action = command.id === "keep" ? "keep" : command.id === "molecule.bondStereo:flipped" ? "flipped" : "geometry";
        if (current.flyout.id) await sendBondStereoPopoverAction({ sessionId: current.flyout.id, action }, opening);
      } else {
        // A drawing tool is credited to the dropdown it was chosen from, so the owning toolbar updates
        // that dropdown's variant and highlight and no other control's. The claim names no toolbar:
        // Rust takes it from this popover's verified opening and tells the toolbars before the command
        // lands. An action (align, arrange, ...) carries no claim and moves no highlight.
        const toolChoice = flyoutToolChoiceClaim(command.id);
        await sendPaletteCommand(command.id, { flyoutOpening: opening, ...(toolChoice ? { toolChoice } : {}) });
      }
    } catch {
      // A failed dispatch still dismisses the chosen opening.
    } finally {
      if (contentRef.current === current) hidePopoverWindow();
    }
  };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForToolsetFlyoutKeys(payload => {
      const current = contentRef.current;
      if (disposed || dismissedRef.current || shownContentRef.current !== current || current.kind !== "flyout" ||
          payload.toolsetId !== toolsetId || payload.flyoutId !== current.flyout.flyoutId ||
          !matchesToolsetPopoverOpening(payload, current)) return;
      const bondStereo = current.flyout.variant === "bondStereo";
      if (bondStereo && (platform !== "windows" || payload.sessionId !== current.flyout.id)) return;
      const commands = current.flyout.commands.filter(command => command.enabled);
      if (bondStereo) commands.push(keepBondStereoCommand);
      // Match the inline flyout: both axes navigate, including multi-column ring
      // grids. The owning palette's orientation does not determine its menu's axis.
      const backward = payload.key === "ArrowLeft" || payload.key === "ArrowUp" || (payload.key === "Tab" && payload.shiftKey);
      const index = commands.findIndex(command => command.id === highlightedCommandRef.current);
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(payload.key) || (bondStereo && payload.key === "Tab")) {
        const next = index < 0 ? (backward ? commands.length - 1 : 0)
          : (index + (backward ? commands.length - 1 : 1)) % commands.length;
        highlightedCommandRef.current = commands[next]?.id;
        setHighlightedCommandId(highlightedCommandRef.current);
      } else if ((payload.key === "Enter" || payload.key === " ") && index >= 0) {
        void chooseFlyoutCommand(commands[index]!);
      }
    }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [toolsetId, platform]);

	return (
	  <div ref={shellRef} className="palette-popover-shell" data-popover-kind={content.kind}
      onPointerDownCapture={event => preventPaletteCommandPointerFocus(event, platform)}
      onMouseDownCapture={event => preventPaletteCommandPointerFocus(event, platform)}>
      {content.kind === "flyout" && content.flyout.variant === "bondStereo" ? (
        <div className="bond-stereo-popover" role="dialog" aria-label="E/Z not specified"
          onKeyDown={event => {
            if (event.key !== "Tab" || platform === "windows") return;
            const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            event.preventDefault(); event.stopPropagation();
            buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus({ preventScroll: true });
          }}>
          <strong>E/Z not specified</strong>
          <p>This double bond's geometry wasn't given, so ChemDraft shows it as either E or Z.</p>
          {content.flyout.commands.map(command => <button key={command.id} type="button" disabled={!command.enabled}
            data-keyboard-highlighted={command.enabled && command.id === highlightedCommandId || undefined}
            title={command.disabledReason} data-command-id={command.id} onClick={() => void chooseFlyoutCommand(command)}>{command.title}</button>)}
          <button type="button" data-keyboard-highlighted={highlightedCommandId === "keep" || undefined}
            onClick={() => void chooseFlyoutCommand(keepBondStereoCommand)}>{keepBondStereoCommand.title}</button>
        </div>
      ) : content.kind === "flyout" && content.flyout.variant === "distribute" ? (
        // Plain-text radio choice (Centers / Equal gaps) — icon-less, so it must NOT use the
        // icon+label grid layout below: with no icon element that grid places the lone label in
        // its narrow icon column and ellipsizes it (the "C…" / "E…" bug).
        <div
          className="toolbar-distribute-menu"
          role="menu"
          aria-label={content.flyout.title}
          data-command-flyout-menu={content.flyout.flyoutId}
        >
          {content.flyout.commands.map((command) => (
            <button
              key={command.id}
              type="button"
              role="menuitemradio"
              disabled={!command.enabled}
              aria-checked={command.active}
              data-keyboard-highlighted={command.enabled && command.id === highlightedCommandId || undefined}
              data-command-id={command.id}
              onClick={() => void chooseFlyoutCommand(command)}
            >
              {command.title}
            </button>
          ))}
        </div>
      ) : content.kind === "flyout" ? (
        <div
          className="toolbar-command-flyout-menu"
          role="menu"
          aria-label={`${content.flyout.title} commands`}
          data-command-flyout-menu={content.flyout.flyoutId}
          data-toolbar-command-grid-columns={content.flyout.columns && content.flyout.columns > 1 ? content.flyout.columns : undefined}
          style={toolbarCommandFlyoutGridStyle(content.flyout.columns)}
        >
          {content.flyout.commands.map((command) => (
            <button
              key={command.id}
              type="button"
              role="menuitem"
              disabled={!command.enabled}
              data-keyboard-highlighted={command.enabled && command.id === highlightedCommandId || undefined}
              data-command-id={command.id}
              data-shortcut-label={command.shortcutLabel ?? "No shortcut"}
              data-toolbar-asset={command.assetName}
              className={command.active ? "active" : undefined}
              aria-pressed={command.active || undefined}
              title={command.enabled ? command.title : `${command.title}: ${command.disabledReason ?? "unavailable"}`}
              onClick={() => void chooseFlyoutCommand(command)}
            >
              {(() => {
                const symbolGlyph = symbolToolGlyph(command.id);
                if (symbolGlyph) {
                  return <span className="symbol-tool-glyph" aria-hidden="true">{symbolGlyph}</span>;
                }
                // Flyout snapshots arrive over IPC, so assetName is an untrusted raw string — an
                // unknown key makes toolbarAsset() return undefined and renders a broken <img>.
                // Resolve first, fall through to the named icon when it doesn't resolve.
                const assetSrc = command.assetName
                  ? toolbarAsset(command.assetName as ToolbarAssetName)
                  : undefined;
                if (assetSrc) {
                  return <ToolbarAssetIcon assetName={command.assetName as ToolbarAssetName} src={assetSrc} />;
                }
                return command.icon ? <Icon name={command.icon as IconName} /> : null;
              })()}
              <span className="toolbar-command-label">{command.title}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="art-color-popover" role="dialog" aria-label={content.kind === "textColor" ? "Text color picker" : effectKind ? `${effectKind} effect color picker` : "Art color picker"}>
          <ColorPickerPopoverBody
            key={content.kind === "textColor" ? content.openedAt : effectKind ?? "paint"}
            contextKey={colorContextKey}
            activeColor={currentColor}
            value={value}
            onPreviewColor={content.kind === "textColor" ? applyTextColor : previewColor}
            onCommitColor={content.kind === "textColor" ? applyTextColor : commitColor}
          />
        </div>
      )}
    </div>
  );
}
