import { isDrawingToolCommand } from "./drawingTools";
import { installPopoverEscapeRouting } from "./window-manager/popoverEscape";
import { watchOpenToolbarFlyouts, type OpenToolbarFlyouts } from "./window-manager/openToolbarFlyouts";
import { matchesToolsetPopoverOpening } from "./window-manager/flyoutOpeningRule";
import { isScrollOwnerPress } from "./window-manager/scrollOwnerPress";
import { listenCurrentWindowEvent } from "./window-manager/tauriEvents";
import { onScreenRowWidth } from "./window-manager/popoverPlacement";
import type { ToolbarToolChoiceClaim } from "./window-manager/toolbarToolChoice";
import type { AnalysisReport } from "@chemdraft/analysis-core";
import type { DocumentZoomState } from "./documentZoom";
import { listenForToolsetZoom, requestToolsetZoom } from "./window-manager";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent } from "react";
import { observePaletteHitBoxes } from "./commandHitBoxes";
import { DefaultNativeTextStyle, type NativeTextStyle, type TextSpan } from "@chemdraft/chem-core";
import {
  APPENDABLE_TOOLBAR_WIDGETS,
  PALETTE_TOOLTIP_DOM_EVENT,
  ToolPalette,
  type PaletteTooltipDomDetail,
  type ToolbarFlyoutRequest,
  type ToolbarPopoverAnchor
} from "./ToolPalette";
import { writeClipboardTextItems } from "./clipboard";
import { allShellCommands, drawnStructureSettingsToolsetId, type CommandSpec } from "./commands";
import { createTableInspectorModel, type TableInspectorControl, type TableInspectorModel, type TableInspectorSnapshot } from "./tableInspectorModel";
import { createPhase4Document } from "./documentWorkflow";
import { createDesktopShortcutRegistry, detectDesktopShortcutPlatform } from "./keyboardShortcuts";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { paletteLeavesChordToNativeMenu, paletteMenuShortcut } from "./paletteMenuShortcuts";
import { installNativeFlyoutKeyboard } from "./nativeFlyoutKeyboard";
import { installToolsetContextMenu } from "./nativeToolsetContextMenu";
import { createPaletteTooltipDismissal, dispatchPaletteTooltipDismiss } from "./paletteTooltipDismissal";
import { pollPlacementAgainstFit, pollWorkAreaChanges, workAreaPlacementKey } from "./window-manager/workAreaPoll";
import { disabledControlAtPointer, installPaletteInputFocus, isPaletteInputFocusPending, paletteInputFocusControl, PALETTE_INPUT_FOCUS_COMMIT_EVENT } from "./plugins/pluginPanelInputFocus";
import { installPaletteReturnRelease } from "./paletteReturnRelease";
import { editHistoryDirection, forceDocumentHistoryCommandId, isCleanPaletteNumberInput, isTextEditingElement } from "./editHistoryRouting";
import { applyKeybindingSchemeToCommands } from "./keybindingScheme";
import { useCompoundLayoutSettings } from "./useCompoundLayoutTools";
import { KEYBINDING_SCHEME, loadKeybindingSettings } from "./keybindingSettings";
import { TOOLBAR_SELECTION_KINDS, type ToolbarSelectionModel } from "./toolbars/toolbarSelectionKind";
import { filterToolbarCustomizationCommands } from "./toolbars/toolbarCustomizationCommands";
import { ToolbarCustomizeController } from "./toolbars/CustomizeMainToolbar/ToolbarCustomizeController";
import { CustomizeBar } from "./toolbars/CustomizeMainToolbar/CustomizeBar";
import { GalleryTray } from "./toolbars/CustomizeMainToolbar/GalleryTray";
import { SHELL_COMMAND_IDS } from "./shellCommandIds";
import { useSessionUnavailableCommandIds, withoutSessionUnavailableCommands } from "./sessionUnavailableCommands";
import type { ArtInspectorEffectKind } from "./artInspectorModel";
import {
  createDesktopToolsetRegistry,
  desktopToolsetRegistry,
  compoundLayoutRegistry,
  sessionAvailableRegistry,
  getToolsetPaletteGroups,
  initialToolsetWindowSize,
  paletteCommandGroupsFromItemGroups,
  toolsetUsesResizableWindow,
  type DesktopToolsetDefinition,
  type DesktopToolsetRegistry,
  type ToolbarPaletteGroupModel
} from "./toolsets";
import {
  DEFAULT_TOOLSET_ID,
  closeToolsetWindow,
  closeToolsetPopoverWindow,
  isToolsetPopoverWindowVisible,
  newToolsetPopoverOpening,
  confirmedDrawRatio,
  drawRatioNeedsConfirmation,
  linuxDrawnContentScale,
  linuxReadingPixelRatio,
  measurePaletteDrawRatio,
  sameLinuxPixelRatio,
  paletteAvailableHeight,
  paletteCssToNativeFactor,
  type DrawRatioReading,
  currentWindowLogicalPosition,
  currentWindowLogicalWorkArea,
  currentPaletteWindowSize,
  currentWindowScaleFactor,
  clampCurrentInspectorFrame,
  isDesktopRuntime,
  fitCurrentPaletteWindow,
  dismissToolsetPopovers,
  toolsetPopoverTimestamp,
  hidePaletteFloatingTooltip,
  openToolsetPopoverWindow,
  popoverScreenAnchor,
  prewarmToolsetPopoverWindow,
  prewarmToolsetTooltipWindow,
  listenForPalettePointer,
  listenForCurrentWindowWorkAreaChanges,
  listenForDocumentWindowResize,
  listenForPalettePointerLeave,
  listenForKeybindingSettings,
  listenForToolsetActiveTool,
  listenForToolsetCommandSpecs,
  listenForToolsetCustomizeMode,
  listenForToolsetDefinitions,
  listenForToolsetLayoutState,
  listenForToolsetPopoverContentRequests,
  listenForToolsetTextStyle,
  loadToolsetLayoutState,
  notifyToolsetFlyoutOpening,
  notifyToolsetPopoverClosed,
  requestToolsetCustomizeMode,
  requestToolsetCommandSpecs,
  requestToolsetDefinitions,
  requestToolsetLayoutState,
  requestToolsetActiveTool,
  requestToolsetTextStyle,
  sendToolsetLayoutEdit,
  setToolsetPopoverContent,
  setPaletteCommandHitBoxes,
  sendPaletteCommand,
  sendPaletteCommandCancel,
  sendPaletteInspectorAction,
  sendPaletteCommandCommit,
  sendPaletteCommandPreview,
  showPaletteFloatingTooltip,
  startPaletteWindowDrag,
  toolsetCommandSpecsSignature,
  type ToolsetArtPaintTarget,
  type ToolsetArtStylePayload,
  type ToolsetMoleculeInspectorPayload,
  type ToolsetPopoverAnchor,
  type ToolsetPopoverContent,
  type ToolsetWindowSize
} from "./window-manager";

type PaletteWindowDrag = {
  pointerId: number | undefined;
};

/** Rehydrate persisted palette layout against both the static shell catalog and runtime commands
 *  contributed by user/plugin toolsets. The latter must not be pruned while a detached palette is
 *  waiting for its next layout/spec broadcast. */
export function createPaletteRegistryFromLayoutState(
  layoutState: unknown,
  commandSpecs: readonly CommandSpec[],
  pluginToolsets: readonly DesktopToolsetDefinition[] = []
): DesktopToolsetRegistry {
  return createDesktopToolsetRegistry(
    layoutState,
    new Set([...SHELL_COMMAND_IDS, ...commandSpecs.filter(command => command.source === "plugin").map(command => command.id)]),
    pluginToolsets
  );
}

/** A neutral, empty stand-in for a toolset whose definition hasn't reached this webview yet (a plugin
 *  or user toolbar window before its definitions broadcast lands, or an orphaned window for a toolset
 *  that no longer exists). It carries the window's real id so the title bar, close button, and popover
 *  routing all target the correct window — the point is precisely NOT to masquerade as core.main. The
 *  OS-level window title (set by Rust at open time) still shows the real toolbar name meanwhile. */
function pendingPlaceholderToolset(toolsetId: string): DesktopToolsetDefinition {
  return {
    id: toolsetId,
    title: "",
    source: "plugin",
    defaultVisible: true,
    defaultMode: "floating",
    groups: [{ id: `${toolsetId}.pending`, items: [] }]
  };
}

/**
 * GitHub #304, owner rule for toolbars ("wide OK, hidden verboten"): a fixed toolbar's window is as
 * big as its content, which is laid out at its natural size and never scrolls, by wheel, trackpad,
 * keyboard focus, scrollIntoView or anything else. A toolbar wider than the screen runs off it and
 * the user drags it. App.css makes the content body `overflow: clip` for these windows, so it is not
 * a scroll container at all. This attribute marks a body whose content is taller than the work area
 * (the native window's height is capped there): only that body keeps its vertical scroll, so no
 * tool is ever out of reach.
 */
const TALLER_THAN_WORK_AREA = "data-palette-taller-than-work-area";

/** The content's natural height, whatever the body's height cap and scroll offset. */
function naturalBodyHeight(body: HTMLElement): number {
  const top = body.getBoundingClientRect().top - body.scrollTop;
  let bottom = top;
  for (const child of Array.from(body.children)) bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
  return bottom - top;
}

const SCROLLING_OVERFLOW = new Set(["auto", "scroll", "overlay"]);

/** True when a wheel over `target` belongs to something inside the toolbar that scrolls or takes
 *  wheel input of its own: a form control, or a nested scroller with something to scroll. */
function wheelBelongsInside(target: EventTarget | null, body: HTMLElement | null): boolean {
  if (!(target instanceof Element) || !body?.contains(target)) return false;
  if (body.hasAttribute(TALLER_THAN_WORK_AREA)) return true;
  for (let element: Element | null = target; element && element !== body; element = element.parentElement) {
    if (element.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return true;
    const style = getComputedStyle(element);
    const [shorthandX = "", shorthandY = shorthandX] = style.overflow.split(/\s+/).filter(Boolean);
    const scrollsX = [style.overflowX, shorthandX].some(value => SCROLLING_OVERFLOW.has(value));
    const scrollsY = [style.overflowY, shorthandY].some(value => SCROLLING_OVERFLOW.has(value));
    if ((scrollsX && element.scrollWidth > element.clientWidth) || (scrollsY && element.scrollHeight > element.clientHeight)) {
      return true;
    }
  }
  return false;
}

/**
 * The defensive layer of the #304 fix, for a fixed toolbar's window. `overflow: clip` (App.css)
 * already makes the content body unscrollable, but the page's viewport cannot be made so: CSS turns
 * `clip` on the root into `hidden`, which still scrolls for focus moves, scrollIntoView, find and
 * caret moves, and a viewport narrower than the content is real (before the first fit lands, or
 * where the window manager refuses a frame wider than the screen). So every chrome box (the
 * viewport, html, body, the React root, the shell, the content body and the tool palette itself) is
 * put back at 0 on any scroll of its own, before the frame paints, and a wheel that nothing inside
 * the toolbar consumes is cancelled, so an engine that scrolls a hidden viewport from the wheel
 * thread has nothing to scroll. Nested scrollers (lists, inline popovers, inputs) and a body taller
 * than the work area keep their own scrolling.
 */
function pinFixedToolbarScroll(shell: HTMLElement, body: HTMLElement): () => void {
  const pinned = (): Element[] => {
    const boxes: Element[] = [];
    if (document.scrollingElement) boxes.push(document.scrollingElement);
    boxes.push(document.documentElement, document.body);
    for (let element = shell.parentElement; element && element !== document.body; element = element.parentElement) {
      boxes.push(element);
    }
    boxes.push(shell, ...Array.from(body.children).filter(child => child.classList.contains("tool-palette")));
    // A clipped panel inside the toolbar (the Ring Inspector's tab panel): `hidden` where `clip` is
    // unknown still scrolls for focus moves and scrollIntoView.
    boxes.push(...Array.from(body.querySelectorAll(".molecule-inspector-tab-panel")));
    return boxes;
  };
  const unscroll = (element: Element, keepVertical = false) => {
    if (element.scrollLeft !== 0) element.scrollLeft = 0;
    if (!keepVertical && element.scrollTop !== 0) element.scrollTop = 0;
  };
  const reset = () => {
    for (const element of pinned()) unscroll(element);
    unscroll(body, body.hasAttribute(TALLER_THAN_WORK_AREA));
  };
  const onScroll = (event: Event) => {
    const target = event.target;
    if (target === document || target === body || (target instanceof Element && pinned().includes(target))) reset();
  };
  const onWheel = (event: WheelEvent) => {
    if (!wheelBelongsInside(event.target, body)) event.preventDefault();
  };
  reset();
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => {
    document.removeEventListener("scroll", onScroll, { capture: true });
    document.removeEventListener("wheel", onWheel, { capture: true });
  };
}

const PALETTE_FIT_ATTEMPTS = 3;
const PALETTE_FIT_SETTLE_MS = 50;
/** Linux: how many times, and how long apart, the fit measures again after a reading that asked for
 *  a new ratio and could not be confirmed (a failed size read, or a frame still moving). */
const PALETTE_RATIO_RETRIES = 3;
const PALETTE_RATIO_RETRY_MS = 150;

function readPalettePageRatio(): number {
  const ratio = window.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * Linux: one reading of the physical pixels per CSS pixel this page is drawn at (paletteDrawRatio.ts):
 * the native client size and GTK's window scale, read together, and the viewport after them.
 */
async function readPaletteDrawRatio(): Promise<DrawRatioReading> {
  const [physical, nativeScale] = await Promise.all([
    currentPaletteWindowSize().catch(() => undefined), currentWindowScaleFactor()
  ]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  return { physical, nativeScale, viewport, ratio: measurePaletteDrawRatio(physical, viewport) };
}

/** CSS lengths of this page in native logical lengths, or 1 when the window's scale is unknown. */
function paletteFactor(
  platform: ShortcutPlatform, pageRatio: number, nativeScale: number | undefined, linuxPixelRatio: number | undefined
): number {
  return nativeScale === undefined ? 1 : paletteCssToNativeFactor(platform, pageRatio, nativeScale, linuxPixelRatio);
}

function paletteClientSizeMatches(
  live: ToolsetWindowSize | undefined, target: ToolsetWindowSize, mustCover: boolean
): boolean {
  // Native size conversions can round either dimension by one physical pixel.
  return live !== undefined
    && Math.abs(live.width - target.width) <= 1
    && Math.abs(live.height - target.height) <= 1
    && (!mustCover || (live.width >= target.width && live.height >= target.height));
}

export function PaletteWindow({
  toolsetId = "core.main",
  resizable = false,
  // Interim seam so tests (and, until Phase 4's definition-push, callers) can supply a
  // registry that already includes plugin toolsets. Defaults to the core registry.
  initialRegistry,
  platform = detectDesktopShortcutPlatform()
}: {
  toolsetId?: string;
  resizable?: boolean;
  initialRegistry?: DesktopToolsetRegistry;
  platform?: ShortcutPlatform;
}) {
  useEffect(() => installNativeFlyoutKeyboard(platform), [platform]);
  const dragRef = useRef<PaletteWindowDrag | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // A fixed toolbar: content-fit, never resizable. The two inspectors are resizable by identity
  // (toolsetUsesResizableWindow) and keep their scrolling whichever way their window was opened.
  const fixedToolbar = !resizable && !toolsetUsesResizableWindow(toolsetId);
  useEffect(() => {
    const shell = shellRef.current;
    const body = bodyRef.current;
    if (!fixedToolbar || !shell || !body) return;
    return pinFixedToolbarScroll(shell, body);
  }, [fixedToolbar]);
  // Linux: a fixed toolbar always keeps its natural size and never scrolls (GitHub #304; owner rule
  // for toolbars). If its window comes out narrower than the content, whether by a pixel of
  // rounding at a fractional scale or because the window manager refused a frame wider than the
  // screen, the page clips the overhang instead of showing a viewport scrollbar. The clip and pin
  // above stop the scrolling but not that scrollbar, so this stays, gated on the same
  // `fixedToolbar` as they are: the inspectors are resizable by identity and keep their viewport
  // whether or not their window was opened with the resizable flag. macOS and Windows size the
  // window to the content and are unchanged.
  useEffect(() => {
    if (platform !== "linux" || !fixedToolbar) return;
    const html = document.documentElement;
    const page = document.body;
    const previous = { html: html.style.overflow, page: page.style.overflow };
    html.style.overflow = "hidden";
    page.style.overflow = "hidden";
    return () => {
      html.style.overflow = previous.html;
      page.style.overflow = previous.page;
    };
  }, [platform, fixedToolbar]);
  const settlingBeforeForwardRef = useRef(false);
  const lastLoggedSizeRef = useRef<string>("");
  const sizeAnimationFrameRef = useRef<number | undefined>(undefined);
  // Windows: the page ratio of the last fit native accepted. Kept outside the sizing effect, so an
  // effect restart (a fallback size or the color picker) cannot lose a ratio change it had not
  // fitted yet.
  const fittedRatioRef = useRef<number | undefined>(undefined);
  // Linux: physical pixels per CSS pixel, measured by the content fit where it is not 1 (a
  // fractional KDE scale on XWayland: GTK's scale 1, WebKitGTK drawing 1.5x). Undefined is the CSS
  // path, as before. Read by the fit and by popovers and tooltips placed from this page's
  // coordinates (paletteCssToNativeFactor).
  const linuxPixelRatioRef = useRef<number | undefined>(undefined);
  // Linux: whether linuxPixelRatioRef holds a ratio the content fit has measured (undefined there
  // is then the CSS path, not "not measured yet"), so popovers and tooltips can use it without a
  // reading of their own.
  const drawRatioSettledRef = useRef(false);
  // Linux: a reading taken for a popover or tooltip opening while the fit had none (a press during
  // the first fit, or a resizable palette, which never fits), kept until this window resizes.
  const openingDrawRatioRef = useRef<{ ratio: number | undefined } | undefined>(undefined);
  // Linux: the drawn ratio a popover or tooltip opening places and sizes with. The fit's settled
  // ratio, or a reading kept from an earlier opening, costs nothing (a plain value: no IPC, no
  // wait, at 100% too). Otherwise one reading, which the caller runs alongside its own position
  // read. Undefined off Linux and outside the desktop runtime.
  const openingLinuxPixelRatio = (): number | undefined | Promise<number | undefined> => {
    if (platform !== "linux" || !isDesktopRuntime()) return undefined;
    if (drawRatioSettledRef.current) return linuxPixelRatioRef.current;
    if (openingDrawRatioRef.current) return openingDrawRatioRef.current.ratio;
    return readPaletteDrawRatio().then(reading => {
      if (drawRatioSettledRef.current) return linuxPixelRatioRef.current;
      const ratio = linuxReadingPixelRatio(platform, reading);
      if (reading.ratio !== undefined) openingDrawRatioRef.current = { ratio };
      return ratio;
    }, () => undefined);
  };
  useEffect(() => {
    if (platform !== "linux") return;
    const forget = () => { openingDrawRatioRef.current = undefined; };
    // The scale can change while the palette is hidden, with no resize; a resizable palette never
    // runs the fit, which measures again on show, so a kept reading is dropped on show too.
    const forgetOnShow = () => { if (document.visibilityState === "visible") forget(); };
    window.addEventListener("resize", forget);
    document.addEventListener("visibilitychange", forgetOnShow);
    return () => {
      window.removeEventListener("resize", forget);
      document.removeEventListener("visibilitychange", forgetOnShow);
    };
  }, [platform]);
  const compoundLayoutSettings = useCompoundLayoutSettings();
  const compoundLayoutsEnabled = compoundLayoutSettings.enabled;
  const [unfilteredToolsetRegistry, setToolsetRegistry] = useState(() => initialRegistry ?? desktopToolsetRegistry);
  // Same session rule as the document window: a build without a runnable 3D sidecar omits
  // Interactive 3D from this palette rather than showing it disabled.
  const unavailableCommandIds = useSessionUnavailableCommandIds();
  const toolsetRegistry = useMemo(() => sessionAvailableRegistry(
    compoundLayoutRegistry(unfilteredToolsetRegistry, compoundLayoutsEnabled, compoundLayoutSettings),
    unavailableCommandIds
  ), [unfilteredToolsetRegistry, compoundLayoutsEnabled, compoundLayoutSettings, unavailableCommandIds]);
  const [commandSpecs, setCommandSpecs] = useState<CommandSpec[]>(() =>
    allShellCommands(createPhase4Document(), undefined, {
      registry: initialRegistry ?? desktopToolsetRegistry
    })
  );
  const commandSpecsRef = useRef(commandSpecs);
  const commandSpecsSignatureRef = useRef(toolsetCommandSpecsSignature(commandSpecs));
  const [keybindingSettings, setKeybindingSettings] = useState(loadKeybindingSettings);
  const shortcutOverrides = keybindingSettings.overrides?.[KEYBINDING_SCHEME];
  useEffect(() => installPopoverEscapeRouting(), []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForKeybindingSettings(setKeybindingSettings).then((listener) => {
      if (disposed) {
        listener();
        return;
      }
      unlisten = listener;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const latestLayoutStateRef = useRef<unknown>(undefined);
  // Plugin toolset definitions arrive over IPC (they aren't in the static manifest this webview ships
  // with). Held in a ref so every registry rebuild — layout, command-spec, or definitions — folds in
  // the latest set from one source.
  const pluginToolsetsRef = useRef<readonly DesktopToolsetDefinition[]>([]);
  commandSpecsRef.current = commandSpecs;
  const [activeTool, setActiveTool] = useState("tool.select");
  const [currentZoom, setCurrentZoom] = useState<DocumentZoomState>();
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenForToolsetZoom(state => { if (!disposed) setCurrentZoom(state); }).then(cleanup => {
      if (disposed) { cleanup(); return; }
      stop = cleanup;
      void requestToolsetZoom().catch(() => undefined);
    }).catch(() => undefined);
    return () => { disposed = true; stop?.(); };
  }, []);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [currentTextStyle, setCurrentTextStyle] = useState<NativeTextStyle>(DefaultNativeTextStyle);
  const [currentTextScript, setCurrentTextScript] = useState<TextSpan["script"]>("normal");
  const [currentArtStyle, setCurrentArtStyle] = useState<ToolsetArtStylePayload | undefined>();
  const [currentArtStyleTarget, setCurrentArtStyleTarget] = useState<ToolsetArtPaintTarget>("fill");
  const [colorContextKey, setColorContextKey] = useState<string | undefined>();
  // The main window's active document (`ToolsetTextStylePayload.documentKey`): this palette's open colour
  // chooser or flyout closes when it changes (bond-color-chooser-recolors-other-tab).
  const [documentKey, setDocumentKey] = useState<string | undefined>();
  const [currentMoleculeInspector, setCurrentMoleculeInspector] = useState<ToolsetMoleculeInspectorPayload | undefined>();
  const [currentTable, setCurrentTable] = useState<TableInspectorSnapshot | undefined>();
  const [currentSelection, setCurrentSelection] = useState<ToolbarSelectionModel | undefined>();
  const [currentMolecularInspector, setCurrentMolecularInspector] = useState<AnalysisReport | undefined>();
  const [molecularInspectorBusy, setMolecularInspectorBusy] = useState(false);
  const [molecularInspectorStale, setMolecularInspectorStale] = useState(false);
  // A window opened for a plugin/user toolset starts with the core-only registry (its definition
  // arrives over the definitions IPC channel a beat later). While it's unknown, render an empty
  // placeholder carrying THIS window's real id — never fall back to core.main, which would render the
  // Main toolbar under the plugin's title AND make its close button target the real Main window.
  const knownToolset = toolsetRegistry.get(toolsetId);
  const toolset = useMemo(
    () => knownToolset ?? pendingPlaceholderToolset(toolsetId),
    [knownToolset, toolsetId]
  );
  const commandOverrides = useMemo(
    () => new Map(commandSpecs.map((command) => [command.id, command] as const)),
    [commandSpecs]
  );
  // Keep group ids (customize-mode reorder edits are per-group); itemGroups drops them. An
  // as-yet-unknown toolset (placeholder) isn't in the registry, so render no groups until its
  // definition lands rather than throwing on registry.require().
  const paletteGroups = useMemo(
    () => (knownToolset ? getToolsetPaletteGroups(toolset.id, toolsetRegistry, commandOverrides, compoundLayoutsEnabled, compoundLayoutSettings) : []),
    [knownToolset, commandOverrides, toolset.id, toolsetRegistry, compoundLayoutsEnabled, compoundLayoutSettings]
  );
  const itemGroups = useMemo(() => paletteGroups.map((group) => group.items), [paletteGroups]);
  const { width: fallbackWidth, height: fallbackHeight } = useMemo(
    () => initialToolsetWindowSize(toolset, itemGroups), [itemGroups, toolset]
  );
  // The main window owns live command metadata/availability and publishes snapshots to detached
  // palettes. The state initializer above is only a first-paint fallback before that handshake.
  // Snapshots arrive already remapped to the shortcut set and custom keys; re-applying here covers the
  // first-paint fallback and live custom-key changes (the transform is idempotent by command id).
  // The fallback specs are built before the sidecar status is known: filter them too, so the
  // Customize gallery and shortcuts never offer what the palette leaves out.
  const allCommands = useMemo(
    () => applyKeybindingSchemeToCommands(
      withoutSessionUnavailableCommands(commandSpecs, unavailableCommandIds), shortcutOverrides
    ),
    [commandSpecs, shortcutOverrides, unavailableCommandIds]
  );
  const galleryCommands = useMemo(
    () => filterToolbarCustomizationCommands(allCommands, compoundLayoutSettings),
    [allCommands, compoundLayoutSettings]
  );
  const shortcutRegistry = useMemo(
    () => createDesktopShortcutRegistry(allCommands, { includeDisabled: true, platform, overrides: shortcutOverrides }),
    [allCommands, platform, shortcutOverrides]
  );
  const shortcutRegistryRef = useRef(shortcutRegistry);
  shortcutRegistryRef.current = shortcutRegistry;
  // Every append-mode section widget the gallery can offer (Style Controls, Text Style) — present ones
  // gray out, removed ones (e.g. Style Controls after a drag-out) show as restorable tiles.
  const galleryWidgets = APPENDABLE_TOOLBAR_WIDGETS;

  // In-place customize mode (Main palette only). MainWindow broadcasts the flag; we mirror it and
  // suppress the drag-fighting feeds (pointer-feed hover synthesis, tooltips, popover-dismiss, shell
  // window-drag) while it's on. The ref lets the always-subscribed feed effects read it live.
  const [customizeActive, setCustomizeActive] = useState(false);
  const customizeThisPalette = customizeActive && toolset.id === DEFAULT_TOOLSET_ID;
  const customizeThisPaletteRef = useRef(false);
  customizeThisPaletteRef.current = customizeThisPalette;
  // The Main toolbar keeps its natural width even past the screen's edge (owner decision, 1.2.3),
  // so while customizing, the Done / Restore Defaults row is capped at the part that is on screen.
  const [customizeBarMaxWidth, setCustomizeBarMaxWidth] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!customizeThisPalette || !isDesktopRuntime()) {
      setCustomizeBarMaxWidth(undefined);
      return undefined;
    }
    let active = true;
    let request = 0;
    let stopListening: (() => void) | undefined;
    const measure = () => {
      request += 1;
      const current = request;
      void (async () => {
        const [windowPosition, area] = await Promise.all([
          currentWindowLogicalPosition("outer", { includeScale: true }).catch(() => undefined),
          currentWindowLogicalWorkArea().catch(() => undefined)
        ]);
        const body = bodyRef.current;
        if (!active || current !== request || !windowPosition || !area || !body) return;
        const factor = paletteFactor(platform, window.devicePixelRatio, windowPosition.scale, linuxPixelRatioRef.current);
        const onScreen = onScreenRowWidth(windowPosition.x, body.getBoundingClientRect().left, area, factor);
        setCustomizeBarMaxWidth(onScreen !== undefined && onScreen < body.clientWidth ? onScreen : undefined);
      })().catch(() => undefined);
    };
    measure();
    // A taskbar or Dock change can shrink the work area with no window event: poll for it too.
    const stopAreaPoll = pollWorkAreaChanges(measure, currentWindowLogicalWorkArea);
    void listenForCurrentWindowWorkAreaChanges(measure, true).then((cleanup) => {
      if (active) stopListening = cleanup;
      else cleanup();
    });
    return () => {
      active = false;
      stopAreaPoll();
      stopListening?.();
    };
  }, [customizeThisPalette, platform]);

  useEffect(() => {
    document.documentElement.classList.add("palette-window-html");
    document.body.classList.add("palette-window-body");
    return () => {
      document.documentElement.classList.remove("palette-window-html");
      document.body.classList.remove("palette-window-body");
      if (sizeAnimationFrameRef.current !== undefined) {
        window.cancelAnimationFrame(sizeAnimationFrameRef.current);
      }
    };
  }, []);

  // On macOS the pointer feed is the only hover source, so native :hover, which a click can leave
  // stuck on the clicked button in a panel that never becomes the key window, is switched off by
  // this body class (see the scoped hover rules in App.css). Windows and Linux keep native hover.
  useEffect(() => {
    if (platform !== "macos") {
      return undefined;
    }
    document.body.classList.add("palette-hover-synthetic");
    return () => {
      document.body.classList.remove("palette-hover-synthetic");
    };
  }, [platform]);

  useEffect(() => {
    let active = true;
    void loadToolsetLayoutState()
      .then((layoutState) => {
        if (active && layoutState !== undefined) {
          const nextRegistry = createPaletteRegistryFromLayoutState(
            layoutState,
            commandSpecsRef.current,
            pluginToolsetsRef.current
          );
          latestLayoutStateRef.current = layoutState;
          setToolsetRegistry(nextRegistry);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  // Follow live layout-state changes from the Customize dialog. The registry above is built once at
  // window creation, so without this subscription item hides/reorders/renames would never reach an
  // already-open palette. Also request the current state once subscribed — the disk copy read on
  // mount can be stale while the main window's save chain is still flushing.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenForToolsetLayoutState((layoutState) => {
      if (!active || layoutState === undefined || layoutState === null) {
        return;
      }
      try {
        const nextRegistry = createPaletteRegistryFromLayoutState(
          layoutState,
          commandSpecsRef.current,
          pluginToolsetsRef.current
        );
        latestLayoutStateRef.current = layoutState;
        setToolsetRegistry(nextRegistry);
      } catch {
        // Malformed state: keep showing the last good layout rather than blanking the palette.
      }
    })
      .then((cleanup) => {
        if (!active) {
          cleanup();
          return;
        }
        unlisten = cleanup;
        void requestToolsetLayoutState().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Resolve every persisted command id against the main window's live CommandSpec. This preserves
  // current titles/icons/shortcuts and, importantly, changing enabled state such as Undo/Redo.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenForToolsetCommandSpecs((commands) => {
      if (active) {
        const signature = toolsetCommandSpecsSignature(commands);
        if (signature === commandSpecsSignatureRef.current) {
          return;
        }
        commandSpecsSignatureRef.current = signature;
        commandSpecsRef.current = commands;
        setCommandSpecs(commands);
        if (latestLayoutStateRef.current !== undefined) {
          try {
            setToolsetRegistry(
              createPaletteRegistryFromLayoutState(latestLayoutStateRef.current, commands, pluginToolsetsRef.current)
            );
          } catch {
            // Retain the last good registry if a future schema/version makes rehydration fail.
          }
        }
      }
    })
      .then((cleanup) => {
        if (!active) {
          cleanup();
          return;
        }
        unlisten = cleanup;
        void requestToolsetCommandSpecs().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Learn plugin toolset DEFINITIONS from the main window — this webview ships only the core manifest,
  // so without them a window opened for a plugin toolset can never resolve it (and would render the
  // placeholder forever). Fold the latest definitions into the registry, and request the current set
  // once subscribed since they may have been published before this window finished mounting. Rebuild
  // unconditionally (unlike the command-spec path): a plugin window with no layout customization still
  // needs its definition to render. In production the registry derives purely from the layout/command/
  // plugin refs, so folding them in is complete; the test-only `initialRegistry` seam never broadcasts
  // definitions, so it can't be clobbered here.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenForToolsetDefinitions((toolsets) => {
      if (!active) {
        return;
      }
      pluginToolsetsRef.current = toolsets as DesktopToolsetDefinition[];
      try {
        setToolsetRegistry(
          createPaletteRegistryFromLayoutState(
            latestLayoutStateRef.current,
            commandSpecsRef.current,
            pluginToolsetsRef.current
          )
        );
      } catch {
        // Keep the last good registry if a malformed definition slips past the shape check.
      }
    })
      .then((cleanup) => {
        if (!active) {
          cleanup();
          return;
        }
        unlisten = cleanup;
        void requestToolsetDefinitions().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Follow the customize-mode flag for THIS toolset; request the current state once subscribed so a
  // palette that opened mid-mode picks it up (same request/response shape as layout state).
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenForToolsetCustomizeMode((payload) => {
      if (active && payload.toolsetId === toolset.id) {
        setCustomizeActive(payload.active);
      }
    })
      .then((cleanup) => {
        if (!active) {
          cleanup();
          return;
        }
        unlisten = cleanup;
        void requestToolsetCustomizeMode().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, [toolset.id]);

  // All non-button settings borrow the keyboard: otherwise Delete reaches the drawing
  // after a checkbox/slider/select click. Command buttons keep the document's keyboard.
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const uninstallLease = installPaletteInputFocus(shell, platform,
      (event) => !!paletteMenuShortcut(event, shortcutRegistryRef.current));
    // Return in an inspector number field, or a colour picker's HEX or channel field, commits
    // and then hands the keyboard back to the document window (C-00 8c; paletteReturnRelease.ts).
    const uninstallReturnRelease = installPaletteReturnRelease(shell);
    return () => {
      uninstallReturnRelease();
      uninstallLease();
    };
  }, [platform]);

  useEffect(() => {
    if (!resizable || !knownToolset || !isDesktopRuntime()) return;

    let disposed = false;
    let timer: number | undefined;
    let unlisten: (() => void) | undefined;
    // Let a native drag cross the screen edge before bringing the full frame back into view.
    const scheduleClamp = () => {
      if (disposed) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void clampCurrentInspectorFrame().catch(() => undefined);
      }, 150);
    };
    // Taskbar or Dock changes can shrink the work area without a move or a webview resize.
    const stopAreaPoll = pollWorkAreaChanges(scheduleClamp, currentWindowLogicalWorkArea);
    void listenForCurrentWindowWorkAreaChanges(scheduleClamp).then(cleanup => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stopAreaPoll();
      unlisten?.();
    };
  }, [knownToolset, resizable]);

  useEffect(() => {
    if (resizable || !knownToolset) return;

    const shell = shellRef.current;
    let disposed = false;
    let sizing = false;
    let pending = false;
    let verifiedFit: { key: string; target: ToolsetWindowSize } | undefined;
    let failedKey: string | undefined;
    let handledPlacementKey: string | undefined;
    // Linux: a reading asked for another ratio and its confirmation was inconclusive (a size read
    // failed, or the frame moved between the two readings). Nothing else may follow it: a scale
    // change sends no resize while the frame stays put, and the second reading failing left a
    // toolbar at its 100% size at 150% for good. So the fit measures again, a bounded number of
    // times (ratioRetries), until a reading is conclusive.
    let ratioInconclusive = false;
    let ratioRetries = 0;
    let ratioRetryTimer: number | undefined;
    // Windows: a fit at another page ratio than the last accepted one (fittedRatioRef) follows a
    // live Text size change, and says so (`rescaled`), so native placement can bring a toolbar that
    // grew past its work area back inside it. A display-scale change moves the ratio too, but
    // Windows has already resized the window for its new DPI by then, so native sees the grown size
    // as the size before and does not move the toolbar.
    const readClientSize = () => currentPaletteWindowSize().catch(() => undefined);
    // Linux: the physical pixels per CSS pixel this page is drawn at (paletteDrawRatio.ts). A
    // changed ratio is taken only when a second reading from the same native frame agrees, so a
    // frame read just before WebKit's viewport followed it is never fitted to. At 100% (and GTK
    // scale 2 at 200%) a reading never asks for that second one and its wait: the page is drawn at
    // GTK's scale, and a reading taken while the viewport lags a fit's new frame still has an axis
    // exactly at GTK's scale (linuxReadingPixelRatio).
    const settleLinuxPixelRatio = async (): Promise<number | undefined> => {
      const accepted = linuxPixelRatioRef.current;
      const first = await readPaletteDrawRatio();
      if (disposed) return accepted;
      if (!drawRatioNeedsConfirmation(platform, accepted, first)) {
        if (first.ratio !== undefined) drawRatioSettledRef.current = true;
        // A reading that measured nothing cannot say a ratio measured before still holds (after a
        // scale change while hidden it is the only reading the show takes, and no resize follows):
        // measure again. Where no reading has ever measured one, nothing changes.
        else if (drawRatioSettledRef.current) ratioInconclusive = true;
        return accepted;
      }
      await new Promise(resolve => window.setTimeout(resolve, PALETTE_FIT_SETTLE_MS));
      if (disposed) return accepted;
      const second = await readPaletteDrawRatio();
      // A restarted effect has measured for itself by now: this older reading must not overwrite it.
      if (disposed) return accepted;
      const confirmed = confirmedDrawRatio(platform, accepted, first, second);
      linuxPixelRatioRef.current = confirmed;
      // Settled when the second reading itself gives the ratio kept. A refused change keeps the
      // previous state, and is measured again (ratioInconclusive): a resize may never come.
      const conclusive = second.ratio !== undefined
        && sameLinuxPixelRatio(linuxReadingPixelRatio(platform, second), confirmed);
      if (conclusive) drawRatioSettledRef.current = true;
      ratioInconclusive = !conclusive;
      return confirmed;
    };
    const applySize = async () => {
      if (disposed) return;
      if (sizing) {
        pending = true;
        return;
      }
      sizing = true;
      try {
        const area = await currentWindowLogicalWorkArea();
        if (disposed) return;
        const pageRatio = platform === "windows" ? readPalettePageRatio() : undefined;
        if (pageRatio !== undefined) watchResolution(pageRatio);
        // Linux: undefined at 100% and wherever GTK's scale already matches the page (the CSS path).
        const linuxPixelRatio = platform === "linux" && isDesktopRuntime() ? await settleLinuxPixelRatio() : undefined;
        if (disposed) return;
        // Cap the shared body, not individual inspector sections. The grip rail sits beside the body,
        // not above it, so the body may use the full work-area height. Measure only after applying
        // the monitor-based cap (never a vh feedback loop).
        const availableHeight = paletteAvailableHeight(area, pageRatio ?? linuxPixelRatio);
        if (bodyRef.current) {
          bodyRef.current.style.maxHeight = `${Math.max(0, availableHeight)}px`;
          // Only content taller than the work area keeps a vertical scroll (fixed toolbars, App.css).
          bodyRef.current.toggleAttribute(TALLER_THAN_WORK_AREA, naturalBodyHeight(bodyRef.current) > Math.max(0, availableHeight) + 1);
        }
        // Fit the window to the palette's own content in BOTH dimensions. The shell is
        // width/height:max-content (see CSS), so its measured box is the natural content size:
        // the window shrinks when the manifest size is too big (blank gaps) and grows when
        // content is larger (crowded rows). colorPickerOpen reserves room for the open swatch.
        // A fixed palette always reports its natural size, on every platform: it is never shrunk,
        // scaled, wrapped or given a scrollbar, even when it is wider than the work area or the
        // window's reported viewport (owner rule for toolbars). It may then run off the screen, and
        // the user drags it.
        const rect = shell?.getBoundingClientRect();
        const contentWidth = rect ? Math.ceil(rect.width) : 0;
        const contentHeight = rect ? Math.ceil(rect.height) : 0;
        const width = contentWidth || fallbackWidth;
        const height = Math.min(availableHeight,
          Math.max(colorPickerOpen ? 292 : 0, contentHeight || fallbackHeight));
        if (width <= 0 || height <= 0) return;
        // Dev-only size probe: open the palette window's devtools console to read exact
        // content-vs-window numbers for any palette that still looks wrong.
        if (import.meta.env.DEV) {
          const key = `${contentWidth}x${contentHeight}->${width}x${height}`;
          if (lastLoggedSizeRef.current !== key) {
            lastLoggedSizeRef.current = key;
            console.log(`[palette-size] ${toolset.id}: content ${contentWidth}x${contentHeight} -> window ${width}x${height}`);
          }
        }
        const placementKey = workAreaPlacementKey(area, pageRatio);
        if (!isDesktopRuntime()) {
          handledPlacementKey = placementKey;
          return;
        }
        const sizeKey = `${width}x${height}`;
        // Linux: a measured ratio (fractional scale) gives the same CSS size another physical frame.
        const placedKey = `${sizeKey}:${placementKey}${linuxPixelRatio === undefined ? "" : `@${linuxPixelRatio}`}`;
        // Linux: Rust places a palette against its monitor's work area (toolset_content_placement:
        // the height is capped there and the frame rounded at the monitor's scale; the width is
        // never capped), so one natural size can need a different frame on another monitor or scale.
        // Windows: the physical target also depends on the page ratio.
        const key = platform === "linux" ? placedKey : pageRatio === undefined ? sizeKey : `${sizeKey}@${pageRatio}`;
        // An exhausted fit stops only for its own placement: a new monitor, scale or work area
        // gets fresh attempts on every platform.
        if (placedKey === failedKey) return;
        const pageFits = () => pageRatio === undefined || (window.innerWidth >= width && window.innerHeight >= height);
        const queueIfRatioChanged = () => {
          if (pageRatio === undefined || readPalettePageRatio() === pageRatio) return false;
          pending = true;
          return true;
        };
        if (verifiedFit?.key === key) {
          // A later native resize can overwrite a verified fit without changing the measured shell.
          // Only the native frame decides: a viewport narrower than the natural width (a window
          // running off a narrow screen) is not a reason to re-send. Windows also needs the page to
          // cover the content at its live ratio.
          const live = await readClientSize();
          if (disposed || queueIfRatioChanged()) return;
          if (paletteClientSizeMatches(live, verifiedFit.target, pageRatio !== undefined) && pageFits()) return;
        }
        if (disposed) return;
        verifiedFit = undefined;
        failedKey = undefined;

        let target: ToolsetWindowSize | undefined;
        let live: ToolsetWindowSize | undefined;
        let nativeFits = false;
        let resizeError: string | undefined;
        const fittedRatio = fittedRatioRef.current;
        const rescaled = pageRatio !== undefined && fittedRatio !== undefined && pageRatio !== fittedRatio;
        const windowsSizing = pageRatio === undefined ? undefined
          : rescaled ? { pixelRatio: pageRatio, rescaled } : { pixelRatio: pageRatio };
        for (let attempt = 0; attempt < PALETTE_FIT_ATTEMPTS; attempt += 1) {
          try {
            const requested = await fitCurrentPaletteWindow({ width, height }, area, windowsSizing, linuxPixelRatio);
            // Minimized (Windows: or its document is). A work-area event can try again, and on
            // Windows the document's restore refits a ratio that changed meanwhile (refitIfRatioChanged).
            if (!requested) return;
            target = requested;
            if (pageRatio !== undefined) fittedRatioRef.current = pageRatio;
            resizeError = undefined;
          } catch (error) {
            // On Windows a failed attempt (also a failed WebView2 bounds refresh) drops an earlier
            // attempt's target, so a frame that settles to it later is not verified as fitted
            // (win-toolbar-fit-edge-cases). macOS and Linux keep it: an earlier resize that
            // settles after a later failed request is still verified there.
            if (platform === "windows") target = undefined;
            resizeError = String(error).replace(/\s+/g, " ");
          }
          if (disposed) return;
          // AppKit, Win32 and GTK can acknowledge the request before the client frame settles.
          await new Promise(resolve => window.setTimeout(resolve, PALETTE_FIT_SETTLE_MS));
          if (disposed) return;
          live = await readClientSize();
          if (disposed || queueIfRatioChanged()) return;
          nativeFits = target !== undefined && paletteClientSizeMatches(live, target, pageRatio !== undefined);
          if (target && nativeFits && pageFits()) {
            verifiedFit = { key, target };
            handledPlacementKey = placementKey;
            return;
          }
        }
        failedKey = placedKey;
        handledPlacementKey = placementKey;
        const targetSize = target ? `${target.width}x${target.height} physical px` : `${width}x${height} CSS px`;
        const liveSize = live && !nativeFits ? `${live.width}x${live.height} physical px` : `${window.innerWidth}x${window.innerHeight} CSS px (webview)`;
        console.error(`[palette-size] ${toolset.id} failed to fit after ${PALETTE_FIT_ATTEMPTS} attempts (target ${targetSize}, live ${liveSize})${resizeError ? `: ${resizeError}` : ""}`);
      } finally {
        sizing = false;
        if (!ratioInconclusive) ratioRetries = 0;
        else if (!disposed && ratioRetries < PALETTE_RATIO_RETRIES) {
          ratioRetries += 1;
          window.clearTimeout(ratioRetryTimer);
          ratioRetryTimer = window.setTimeout(scheduleSize, PALETTE_RATIO_RETRY_MS);
        }
        ratioInconclusive = false;
        if (pending && !disposed) {
          pending = false;
          void applySize().catch(() => undefined);
        }
      }
    };

    const scheduleSize = () => {
      if (disposed || sizeAnimationFrameRef.current !== undefined) {
        return;
      }

      sizeAnimationFrameRef.current = window.requestAnimationFrame(() => {
        sizeAnimationFrameRef.current = undefined;
        void applySize().catch(() => undefined);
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
      const ratio = readPalettePageRatio();
      if (ratio === watchedRatio) return;
      watchResolution(ratio);
      scheduleSize();
    };
    if (platform === "windows") watchResolution(readPalettePageRatio());
    void applySize().catch(() => undefined);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleSize);
    if (shell) observer?.observe(shell);
    // A body at its height cap keeps its size while its content grows past the work area, so the
    // content is watched too: the taller-than-work-area scroll (#304) follows it, and nothing is
    // clipped out of reach. A new child (customize mode) is watched as it arrives.
    const contentBody = bodyRef.current;
    const observeContent = () => {
      if (contentBody) for (const child of Array.from(contentBody.children)) observer?.observe(child);
    };
    observeContent();
    const contentChildren = observer && contentBody && typeof MutationObserver !== "undefined"
      ? new MutationObserver(observeContent) : undefined;
    if (contentBody) contentChildren?.observe(contentBody, { childList: true });
    let unlisten: (() => void) | undefined;
    void listenForCurrentWindowWorkAreaChanges(scheduleSize, true).then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    });
    // Windows: a Text size change made while ChemDraft is minimized reaches this page while native
    // reports its frame transient (toolset_frame_is_transient), so the fit is skipped and
    // fittedRatioRef keeps the older ratio. The ratio watcher has already moved on to the new ratio,
    // and restoring the document from the taskbar shows its hidden owned palettes with no move or
    // resize of their own, so nothing tried again: every toolbar kept its old size while its content
    // rendered at the new ratio, clipped (windows-toolbars-clipped-after-minimized-text-change). On
    // the document's restore, or this page becoming visible, refit once if the page ratio differs
    // from the last accepted fit, through applySize: a rescaled fit, like a live change.
    const refitIfRatioChanged = () => {
      if (!disposed && readPalettePageRatio() !== fittedRatioRef.current) scheduleSize();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      // Linux: the scale can change while a palette is hidden (KDE 100% -> 150%), with no resize, no
      // devicePixelRatio change and no work-area change to tell it. Measure again on every show; a
      // ratio that has not changed costs one reading and no resize.
      if (platform === "linux") {
        ratioRetries = 0;
        scheduleSize();
      } else refitIfRatioChanged();
    };
    let unlistenDocumentResize: (() => void) | undefined;
    if (platform === "linux") document.addEventListener("visibilitychange", onVisibilityChange);
    if (platform === "windows") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      void listenForDocumentWindowResize(refitIfRatioChanged).then((cleanup) => {
        if (disposed) cleanup();
        else unlistenDocumentResize = cleanup;
      }).catch(() => undefined);
    }
    // Linux work-area changes can arrive without window events or animation frames. Stop retrying
    // an exhausted fit for that placement, but let the poll refit when the work area changes again.
    const stopAreaPoll = platform === "linux"
      ? pollPlacementAgainstFit(applySize, currentWindowLogicalWorkArea, () => handledPlacementKey)
      : undefined;

    return () => {
      disposed = true;
      window.clearTimeout(ratioRetryTimer);
      observer?.disconnect();
      contentChildren?.disconnect();
      resolution?.removeEventListener("change", onResolutionChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unlistenDocumentResize?.();
      stopAreaPoll?.();
      unlisten?.();
      if (sizeAnimationFrameRef.current !== undefined) {
        window.cancelAnimationFrame(sizeAnimationFrameRef.current);
        sizeAnimationFrameRef.current = undefined;
      }
    };
  }, [colorPickerOpen, fallbackHeight, fallbackWidth, knownToolset, platform, resizable, toolset.id]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetActiveTool((commandId) => {
      setActiveTool(commandId);
    })
      .then((cleanup) => {
        unlisten = cleanup;
        void requestToolsetActiveTool().catch(() => undefined);
      })
      .catch(() => undefined);

    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetTextStyle((payload) => {
      setCurrentTextStyle(payload.currentTextStyle);
      setCurrentTextScript(payload.currentTextScript);
      setCurrentArtStyle(payload.currentArtStyle);
      setCurrentArtStyleTarget(payload.currentArtStyle?.activePaintTarget ?? payload.currentArtStyleTarget ?? "fill");
      setCurrentMoleculeInspector(payload.currentMoleculeInspector);
      setCurrentTable(payload.currentTable);
      setColorContextKey(payload.colorContextKey);
      setDocumentKey(payload.documentKey);
      // Version skew degrades to the pre-variant behavior: an unknown kind reads as no selection
      // model at all rather than freezing the palette on a rejected payload.
      setCurrentSelection(
        payload.currentSelection && TOOLBAR_SELECTION_KINDS.includes(payload.currentSelection.kind)
          ? payload.currentSelection
          : undefined
      );
      // Gated on the report's own fingerprint. Every broadcast arrives as a FRESHLY DESERIALISED
      // object, so `Object.is` can never bail out and a plain `setState` re-rendered the whole pane —
      // `buildInspectorModel`, `reportForSelection`, and the body memo's `toPanelReport` — on a
      // payload identical to the one already on screen. React cannot see that; the fingerprint can.
      setCurrentMolecularInspector((previous) =>
        previous?.fingerprint !== undefined &&
        previous.fingerprint === payload.currentMolecularInspector?.fingerprint
          ? previous
          : payload.currentMolecularInspector
      );
      setMolecularInspectorBusy(payload.molecularInspectorBusy === true);
      setMolecularInspectorStale(payload.molecularInspectorStale === true);
    })
      .then((cleanup) => {
        unlisten = cleanup;
        void requestToolsetTextStyle().catch(() => undefined);
      })
      .catch(() => undefined);

    return () => {
      unlisten?.();
    };
  }, []);

  // Synthesize hover from the Rust pointer feed. This panel never becomes the key window (so
  // clicking it can't steal the document's focus), and macOS only delivers hover/mouseMoved to the
  // key window — so CSS :hover and pointerenter never fire here natively. Rust polls the cursor and
  // pushes window-local coordinates; we resolve the element under them and dispatch bubbling
  // pointerover/out pairs (which React turns into pointerenter/leave — the tooltip trigger), plus a
  // hover class for the :hover styling the OS can't apply.
  useEffect(() => {
    let unlistenMove: (() => void) | undefined;
    let unlistenLeave: (() => void) | undefined;
    let lastElement: Element | null = null;
    // The hovered button itself: its contents can be re-rendered away under the pointer, after
    // which closest() on the detached node no longer finds it.
    let lastHoverable: Element | null = null;
    const HOVER_CLASS = "palette-synthetic-hover";

    const syntheticPointer = (type: string, target: Element, relatedTarget: Element | null, x?: number, y?: number) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerType: "mouse",
          relatedTarget: relatedTarget ?? document.body,
          clientX: x,
          clientY: y
        })
      );
    };
    const swapHoverClass = (next: Element | null) => {
      const nextHoverable = next?.closest(".icon-button, .toolbar-text-button, .toolbar-align-button") ?? null;
      if (nextHoverable !== lastHoverable) {
        lastHoverable?.classList.remove(HOVER_CLASS);
        nextHoverable?.classList.add(HOVER_CLASS);
        lastHoverable = nextHoverable;
      }
    };
    const handleLeave = () => {
      if (!lastElement) {
        return;
      }
      syntheticPointer("pointerout", lastElement, null);
      swapHoverClass(null);
      lastElement = null;
    };
    const handleMove = (x: number, y: number) => {
      // No synthetic hover during customize mode — a button-less pointerover mid-drag confuses
      // dnd-kit's hit-testing and re-arms tooltip timers.
      if (customizeThisPaletteRef.current) {
        handleLeave();
        return;
      }
      const element = document.elementFromPoint(x, y);
      if (element === lastElement) {
        return;
      }
      const previous = lastElement;
      lastElement = element;
      if (previous && !previous.isConnected) {
        // The hovered node was re-rendered away under the cursor: a pointerout on a detached node
        // never reaches React, so its onPointerLeave (the tooltip hide) would be lost. Dismiss
        // every palette tooltip instead; the pointerover below re-requests one for the new node.
        dispatchPaletteTooltipDismiss();
      }
      if (previous) {
        syntheticPointer("pointerout", previous, element);
      }
      if (element) {
        syntheticPointer("pointerover", element, previous, x, y);
      }
      swapHoverClass(element);
    };

    void listenForPalettePointer(toolset.id, (payload) => handleMove(payload.x, payload.y))
      .then((cleanup) => {
        unlistenMove = cleanup;
      })
      .catch(() => undefined);
    // The native leave proves the pointer has gone, so dismiss every palette tooltip even when the
    // synthetic pointerout cannot deliver a leave (its node was re-rendered away, or nothing was
    // tracked). Rust hides the native tooltip window on the same leave (start_palette_pointer_feed).
    // Linux already dismisses on this leave (createPaletteTooltipDismissal, PR #488): once is enough.
    const handleNativeLeave = () => {
      handleLeave();
      if (platform !== "linux") {
        dispatchPaletteTooltipDismiss();
      }
    };
    void listenForPalettePointerLeave(toolset.id, handleNativeLeave)
      .then((cleanup) => {
        unlistenLeave = cleanup;
      })
      .catch(() => undefined);

    return () => {
      unlistenMove?.();
      unlistenLeave?.();
      handleLeave();
    };
  }, [platform, toolset.id]);

  // Relay tooltip visibility from the shells (a DOM CustomEvent — ToolPalette stays
  // runtime-agnostic) into the shared floating tooltip window, converting the shell's client rect
  // to global screen coordinates the same way popovers are anchored. The in-DOM tooltip span is
  // hidden in palette windows: this content-fit window would clip it.
  useEffect(() => {
    // Showing awaits the window position; hiding is immediate. Without a generation token a hide
    // that lands during that await is overtaken by the stale show that resolves after it, and the
    // tooltip reappears for a button the pointer already left (likewise for a fast A→B hover, where
    // A's slower resolve could win). Every show candidate, hide, and teardown invalidates the
    // previous request; the token is re-checked after the await, immediately before emitting.
    let tooltipRequest = 0;
    let tooltipOwner: string | undefined;
    // Linux (B5): also hide when the pointer leaves the palette without a DOM pointerleave (native
    // leave, page hidden, idle last resort). Inert on macOS and Windows.
    const dismissal = createPaletteTooltipDismissal({
      platform,
      dismiss: () => {
        tooltipOwner = undefined;
        tooltipRequest += 1;
        dispatchPaletteTooltipDismiss();
        void hidePaletteFloatingTooltip().catch(() => undefined);
      },
      subscribePointerLeave: handler => listenForPalettePointerLeave(toolset.id, handler)
    });
    const handleTooltip = (event: Event) => {
      if (customizeThisPaletteRef.current) {
        tooltipRequest += 1;
        dismissal.hidden();
        void hidePaletteFloatingTooltip().catch(() => undefined);
        return;
      }
      const detail = (event as CustomEvent<PaletteTooltipDomDetail>).detail;
      if (!detail) {
        return;
      }
      if (!detail.visible || !detail.anchor || !(detail.title || detail.description)) {
        // React can clean up A after B has announced its tooltip. Only the current owner hides it.
        if (detail.ownerId && detail.ownerId !== tooltipOwner) return;
        tooltipOwner = undefined;
        tooltipRequest += 1;
        dismissal.hidden();
        void hidePaletteFloatingTooltip().catch(() => undefined);
        return;
      }
      const { title, description, shortcut, anchor } = detail;
      tooltipOwner = detail.ownerId;
      tooltipRequest += 1;
      dismissal.shown();
      const request = tooltipRequest;
      const pageRatio = window.devicePixelRatio;
      void (async () => {
        const drawRatio = openingLinuxPixelRatio();
        const windowPosition = await currentWindowLogicalPosition("outer", { includeScale: true }).catch(() => undefined);
        const linuxPixelRatio = drawRatio instanceof Promise ? await drawRatio : drawRatio;
        if (!windowPosition || request !== tooltipRequest) {
          return;
        }
        const factor = paletteFactor(platform, pageRatio, windowPosition.scale, linuxPixelRatio);
        // Linux at a fractional KDE scale: the tooltip's page is drawn at this palette's ratio, and
        // it sizes its window with it (paletteTooltipWindowSize). Absent everywhere else.
        const linuxContentScale = linuxDrawnContentScale(platform, linuxPixelRatio, windowPosition.scale);
        await showPaletteFloatingTooltip({
          title: title ?? "",
          description,
          shortcut,
          anchorCenterX: windowPosition.x + ((anchor.left + anchor.right) / 2) * factor,
          belowY: windowPosition.y + (anchor.bottom + 6) * factor,
          aboveY: windowPosition.y + (anchor.top - 6) * factor,
          ...(linuxContentScale === undefined ? {} : { linuxContentScale }),
          sourceToolsetId: toolset.id
        });
      })().catch(() => undefined);
    };
    window.addEventListener(PALETTE_TOOLTIP_DOM_EVENT, handleTooltip);
    return () => {
      tooltipRequest += 1;
      dismissal.dispose();
      window.removeEventListener(PALETTE_TOOLTIP_DOM_EVENT, handleTooltip);
      void hidePaletteFloatingTooltip().catch(() => undefined);
    };
  }, [platform, toolset.id]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const menuCommand = paletteMenuShortcut(event, shortcutRegistry);
      if (menuCommand) {
        const drafts = shellRef.current?.querySelectorAll<HTMLElement>('[data-palette-number-draft="true"]');
        // Settle into the original document before Save/Export or a tab change. Commits
        // and commands share ordered IPC; suppress AppKit's menu when settling a draft.
        if (paletteLeavesChordToNativeMenu(menuCommand, platform) && !drafts?.length) return;
        event.preventDefault();
        settlingBeforeForwardRef.current = true;
        try {
          drafts?.forEach((control) => control.dispatchEvent(new Event(PALETTE_INPUT_FOCUS_COMMIT_EVENT)));
        } finally {
          settlingBeforeForwardRef.current = false;
        }
        const leased = isPaletteInputFocusPending(shellRef.current) || !!paletteInputFocusControl(shellRef.current);
        void (leased ? sendPaletteCommand(menuCommand, { preserveInputFocus: true })
          : sendPaletteCommand(menuCommand)).catch(() => undefined);
        return;
      }
      // WebKit/WebView2 can temporarily target body during a control click. The leased
      // destination still owns editing keys; a disabled control uses the shell as its sink.
      const target = event.target instanceof Element && event.target !== document.body
        && event.target !== shellRef.current ? event.target : paletteInputFocusControl(shellRef.current) ?? null;
      // Clean inspector numbers and non-text controls delegate history to the document.
      // Select type-ahead and every uncommitted typed draft retain native behavior.
      const controlHistory = (isCleanPaletteNumberInput(target) || !!target?.closest("select")) &&
        !event.isComposing && (event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase());
      if (event.defaultPrevented || isPaletteInputFocusPending(shellRef.current) ||
        target?.matches(":disabled") || (target?.closest("select") && !controlHistory) ||
        (isTextEditingElement(target) && !controlHistory)) return;
      // Activation, value and editing keys belong to every form control. In
      // particular, Delete/Backspace here must never delete document objects.
      if (target?.closest("input, textarea, select, button") &&
        [" ", "Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) return;
      // The shared registry conservatively ignores all form controls. Palette non-text
      // controls keep document shortcuts, so resolve from their surrounding surface.
      const commandId = shortcutRegistry.resolve({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        target: target?.closest("input, select")?.parentElement ?? event.target
      });
      if (controlHistory && commandId !== "edit.undo" && commandId !== "edit.redo") return;
      if (!commandId) return;

      event.preventDefault();
      void sendPaletteCommand(editHistoryDirection(commandId) ? forceDocumentHistoryCommandId(commandId) : commandId).catch(() => undefined);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [shortcutRegistry, platform]);

  const invokeCommand = (commandId: string) => {
    // A tool can be activated by keyboard or a synthesized click without a
    // pointerdown. Selecting it also ends any previous flyout interaction.
    if (isDrawingToolCommand(commandId)) dismissPaletteFlyouts();
    void sendPaletteCommand(commandId).catch(() => undefined);
  };
  // A drawing tool chosen through one of this palette's controls: the claim rides with the command, and
  // Rust credits it to this window's own toolset when it tells the other toolbar windows.
  const invokeToolChoice = (commandId: string, toolChoice: ToolbarToolChoiceClaim) => {
    if (isDrawingToolCommand(commandId)) dismissPaletteFlyouts();
    void sendPaletteCommand(commandId, { toolChoice }).catch(() => undefined);
  };
  const invokeCommandRef = useRef(invokeCommand);
  invokeCommandRef.current = invokeCommand;
  // Right-click (Control-click on macOS) anywhere on the toolbar: the grip, a gap or a button opens
  // the toolbar's native menu on the document window, and the press never reaches what is under it.
  // Only the toolset id is sent; Rust builds the menu's items for the toolset of this window.
  // A placeholder for a toolset whose definition has not arrived yet, and customize mode, get no menu.
  const contextMenuToolsetIdRef = useRef<string | undefined>(undefined);
  contextMenuToolsetIdRef.current = knownToolset ? toolset.id : undefined;
  useEffect(() => installToolsetContextMenu(window, {
    platform,
    toolsetId: () => customizeThisPaletteRef.current ? undefined : contextMenuToolsetIdRef.current,
    onInvoke: commandId => invokeCommandRef.current(commandId)
  }), [platform]);
  // A preview, commit or cancel carries the document this palette showed when it was made: if another document is
  // active by the time it reaches the main window, it is dropped there (palette-value-applies-to-other-tab).
  const forDocument = documentKey !== undefined ? { documentKey } : undefined;
  const previewCommand = (commandId: string) => {
    void (forDocument ? sendPaletteCommandPreview(commandId, forDocument) : sendPaletteCommandPreview(commandId))
      .catch(() => undefined);
  };
  const commitPreviewCommand = (commandId: string) => {
    void (settlingBeforeForwardRef.current
      ? sendPaletteCommandCommit(commandId, { settleBeforeForward: true, ...forDocument })
      : forDocument ? sendPaletteCommandCommit(commandId, forDocument) : sendPaletteCommandCommit(commandId)
    ).catch(() => undefined);
  };
  const cancelPreviewCommand = () => {
    void (forDocument
      ? sendPaletteCommandCancel("palette.preview.cancel", forDocument)
      : sendPaletteCommandCancel("palette.preview.cancel")).catch(() => undefined);
  };
  // The two Molecular Inspector actions the detached palette never forwarded, so its Copy button
  // reported success onto an empty clipboard and its interpretation select was inert. That is the
  // SHIPPING desktop path (`shouldDefaultToNativePalettes()`); the web-preview branch supplied these
  // directly and worked, which is why it survived review.
  //
  // Copy is handled HERE rather than routed to the main window: the pane hands over the already
  // rendered text, and the palette can reach the clipboard perfectly well. Going through the same
  // `writeClipboardTextItems` helper the rest of the app uses is what makes the failure legible —
  // it returns false when the write did not happen, which the pane needs in order not to claim it did.
  const molecularInspectorCopy = (text: string) => {
    void writeClipboardTextItems([{ type: "text/plain", text }]).catch(() => false);
  };
  // Changing the interpretation re-runs the analysis, which only the main window can do.
  const molecularInspectorChangeInterpretation = (interpretationId: string | undefined) => {
    void sendPaletteInspectorAction({ kind: "interpretation", interpretationId }).catch(() => undefined);
  };

  // The colour picker and the flyout dropdowns open in this palette's own floating popover window
  // (they overflow the little palette and float over the document). The window is content-agnostic,
  // so opening one after another just swaps its content — no second window to keep in sync. `anchor`
  // is a client rect inside this webview; add our window position to get screen coords. We remember
  // the last content so the window can re-request it after it mounts (the create-vs-emit race);
  // `undefined` until the first real open, so a prewarmed popover's mount request — which fires with
  // no open in flight — gets no answer and the hidden window stays hidden.
  // Content AND anchor: the replay below must be able to answer with everything the direct push
  // carries, or a popover that learns its content from the replay (the create-vs-emit race this ref
  // exists for) never learns where it belongs and lands displaced after its content-fit resize.
  const lastPopoverPayloadRef = useRef<{ content: ToolsetPopoverContent; anchor: ToolsetPopoverAnchor } | undefined>(
    undefined
  );
  const popoverOperationsRef = useRef(Promise.resolve());
  const pendingPopoverOperationsRef = useRef(0);
  // A flyout press invalidates older work immediately, even while its native open is queued.
  // Swatch presses themselves remain ordered toggles rather than cancelling one another.
  const popoverRequestRef = useRef(0);
  const enqueuePopoverOperation = (operation: () => Promise<void>) => {
    ++pendingPopoverOperationsRef.current;
    popoverOperationsRef.current = popoverOperationsRef.current.then(operation).catch(() => undefined)
      .finally(() => { --pendingPopoverOperationsRef.current; });
  };

  const dismissPaletteFlyouts = () => {
    // A native open may still be queued when this click arrives. Invalidate it
    // immediately and clear its mount replay. Hide now, without waiting for a
    // slow native open/content acknowledgement in popoverOperationsRef. Retain
    // the ordered close as a barrier before the next open: pending old work may
    // still finish, but cannot reveal or close a newer generation.
    ++popoverRequestRef.current;
    const opening = lastPopoverPayloadRef.current?.content;
    lastPopoverPayloadRef.current = undefined;
    const pendingWork = pendingPopoverOperationsRef.current > 0;
    const hidden = closeToolsetPopoverWindow(toolset.id, opening?.openedAt, opening?.generation).catch(() => undefined);
    enqueuePopoverOperation(async () => {
      await hidden;
      if (pendingWork) await closeToolsetPopoverWindow(toolset.id, opening?.openedAt, opening?.generation);
    });
    void dismissToolsetPopovers(toolsetPopoverTimestamp()).catch(() => undefined);
  };
  // Another active document (a tab switch, New, Open, a closed tab): this palette's popover, a colour chooser
  // or a flyout, closes without committing (owner decision, 1.2.6). The main window rolled its preview back.
  const dismissPaletteFlyoutsRef = useRef(dismissPaletteFlyouts);
  dismissPaletteFlyoutsRef.current = dismissPaletteFlyouts;
  const previousDocumentKeyRef = useRef(documentKey);
  useEffect(() => {
    const previous = previousDocumentKeyRef.current;
    previousDocumentKeyRef.current = documentKey;
    if (previous === undefined || previous === documentKey) return;
    if (lastPopoverPayloadRef.current || pendingPopoverOperationsRef.current > 0) dismissPaletteFlyoutsRef.current();
  }, [documentKey]);

  // Which of this palette's native flyouts is open, as far as the broadcasts and the OS confirm it.
  const openFlyoutsRef = useRef<OpenToolbarFlyouts | undefined>(undefined);
  useEffect(() => {
    const watcher = watchOpenToolbarFlyouts(toolset.id);
    openFlyoutsRef.current = watcher;
    return () => {
      watcher.dispose();
      if (openFlyoutsRef.current === watcher) openFlyoutsRef.current = undefined;
    };
  }, [toolset.id]);
  // The press this palette judged a closing press on a flyout's own button (see the pointer-down
  // listener below). The button asks for it, so the press arms no hold and invokes nothing.
  const flyoutClosingPressRef = useRef<{ press: Event; flyoutId: string } | undefined>(undefined);
  const isFlyoutClosingPress = (flyoutId: string, press: Event) => {
    const closing = flyoutClosingPressRef.current;
    return closing !== undefined && closing.press === press && closing.flyoutId === flyoutId;
  };
  // A primary press on the button whose flyout this palette opened, and which is still on screen,
  // closes that flyout. It goes through the same serialized close as any click-away, which also
  // clears the mount replay, so a cold popover that mounts late cannot reopen it. When in doubt the
  // press is not a closing press: the pointer-down listener below dismisses every open flyout, and
  // the press behaves as a normal one.
  const closeFlyoutForOwnerPress = (flyoutId: string) => {
    const watcher = openFlyoutsRef.current;
    const opening = watcher?.openFlyout(flyoutId);
    const last = lastPopoverPayloadRef.current?.content;
    if (!watcher || !opening || last?.kind !== "flyout" || last.flyout.flyoutId !== flyoutId ||
        !matchesToolsetPopoverOpening(opening, last)) return false;
    watcher.forget(opening);
    dismissPaletteFlyouts();
    return true;
  };

  const openPopover = async (anchor: ToolbarPopoverAnchor, pageRatio: number, kind: string, content: ToolsetPopoverContent, request: number) => {
    const isCurrent = () => popoverRequestRef.current === request;
    if (!isCurrent()) return false;
    // No silent origin fallback: a failed position read once sent the first popover
    // open to the anchor offset from (0,0) — inches from its button — while every
    // later open worked. Retry once, then abort; a popout that doesn't appear (and
    // works on the next press) beats one that appears in the wrong place.
    const drawRatio = openingLinuxPixelRatio();
    let windowPosition = await currentWindowLogicalPosition("outer", { includeScale: true }).catch(() => undefined);
    if (!isCurrent()) return false;
    if (!windowPosition) {
      windowPosition = await currentWindowLogicalPosition("outer", { includeScale: true }).catch(() => undefined);
      if (!isCurrent()) return false;
    }
    if (!windowPosition) {
      return false;
    }
    const linuxPixelRatio = drawRatio instanceof Promise ? await drawRatio : drawRatio;
    if (!isCurrent()) return false;
    const factor = paletteFactor(platform, pageRatio, windowPosition.scale, linuxPixelRatio);
    // Linux at a fractional KDE scale: the popover's page is drawn at this palette's ratio, so it
    // sizes its window, and is placed, with it (drawnWindowLogicalSize). Absent everywhere else.
    const linuxContentScale = linuxDrawnContentScale(platform, linuxPixelRatio, windowPosition.scale);
    // Opens below the button; `flipY` is where its bottom edge goes when the popover flips above
    // the button, and the button's own rect rides along, so the popover stays inside the work area,
    // never under the taskbar or Dock (popoverScreenAnchor, placePopoverForOpening).
    const placedAnchor = popoverScreenAnchor(windowPosition, anchor, factor);
    const screenAnchor = linuxContentScale === undefined ? placedAnchor : { ...placedAnchor, linuxContentScale };
    // Armed only once the open is actually going through. Priming it before the abortable read
    // above meant a press that never opened anything still armed the replay, so the prewarmed
    // window's mount request got answered and revealed a popover nobody asked for at (0, 0).
    lastPopoverPayloadRef.current = { content, anchor: screenAnchor };
    await openToolsetPopoverWindow(toolset.id, kind, screenAnchor.x, screenAnchor.y);
    if (!isCurrent() || lastPopoverPayloadRef.current?.content !== content) return false;
    // The anchor rides along so the popover can re-assert its position AFTER sizing to
    // content — a bottom-anchored macOS resize otherwise shifts the first open down by
    // the height delta (Rust positions the old-size window; the resize moves its top).
    await setToolsetPopoverContent(toolset.id, content, screenAnchor);
    return isCurrent() && lastPopoverPayloadRef.current?.content === content;
  };

  // Flyout opens and swatch toggles share the entire native operation, including visibility reads.
  // Snapshot the opening before awaiting: a late reply never authorizes closing its replacement.
  const openColorPopover = (anchor: ToolbarPopoverAnchor, kind: "artColor" | "textColor" = "artColor", effectKind?: ArtInspectorEffectKind) => {
    const pageRatio = window.devicePixelRatio;
    const request = popoverRequestRef.current;
    enqueuePopoverOperation(async () => {
      if (popoverRequestRef.current !== request) return;
      const opening = lastPopoverPayloadRef.current?.content;
      const isCurrent = () => popoverRequestRef.current === request && lastPopoverPayloadRef.current?.content === opening;
      if (opening?.kind === kind && (opening.kind !== "artColor" || opening.effectKind === effectKind)) {
        const visible = await isToolsetPopoverWindowVisible(toolset.id);
        if (!isCurrent()) return;
        if (visible) {
          const requestedAt = toolsetPopoverTimestamp();
          await dismissToolsetPopovers(requestedAt, undefined, [{
            toolsetId: toolset.id, openedAt: opening.openedAt, generation: opening.generation
          }]);
          if (!isCurrent()) return;
          await closeToolsetPopoverWindow(toolset.id, opening.openedAt, opening.generation);
          if (!isCurrent()) return;
          lastPopoverPayloadRef.current = undefined;
          return;
        }
      }
      const content: ToolsetPopoverContent = { kind, ...(kind === "artColor" ? { effectKind } : {}), ...newToolsetPopoverOpening() };
      if (await openPopover(anchor, pageRatio, kind, content, request)) {
        await requestToolsetTextStyle();
      }
    });
  };

  const openFlyoutPopover = (request: ToolbarFlyoutRequest) => {
    const pageRatio = window.devicePixelRatio;
    const sequence = ++popoverRequestRef.current;
    const opening = newToolsetPopoverOpening();
    const content: ToolsetPopoverContent = { kind: "flyout", flyout: request.flyout, ...opening };
    const pending = platform === "windows" && request.flyout.variant !== "bondStereo"
      ? notifyToolsetFlyoutOpening({ toolsetId: toolset.id, flyoutId: request.flyout.flyoutId, ...opening }).catch(() => undefined)
      : undefined;
    enqueuePopoverOperation(async () => {
      if (pending) await pending;
      let opened = false;
      try {
        opened = await openPopover(request.anchor, pageRatio, "flyout", content, sequence);
      } finally {
        if (pending && !opened) {
          if (lastPopoverPayloadRef.current?.content === content) lastPopoverPayloadRef.current = undefined;
          await notifyToolsetPopoverClosed(toolset.id, opening.openedAt, opening.generation);
        }
      }
    });
  };

  // Build this palette's popover window hidden, ahead of the first flyout/color press. The cold
  // build (a fresh webview loading the app bundle) is the slow part of a popover open — leaving it
  // to the first press made that press look unresponsive for a second or more. Deferred briefly so
  // palette startup itself stays snappy; by the first hold the window is warm and opens in a frame
  // or two. The shared tooltip window is prewarmed here too, before the popover because a hover
  // comes before a press; it is built on this deferred path rather than at launch so it never
  // delays the palettes themselves.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void prewarmToolsetTooltipWindow()
        .then(() => prewarmToolsetPopoverWindow(toolset.id))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [toolset.id]);

  // If this palette goes away, don't leave its popover window orphaned on screen.
  useEffect(() => {
    return () => {
      ++popoverRequestRef.current;
      const opening = lastPopoverPayloadRef.current?.content;
      enqueuePopoverOperation(async () => {
        await closeToolsetPopoverWindow(toolset.id, opening?.openedAt, opening?.generation);
      });
    };
  }, [toolset.id]);

  // The popover window re-requests its content once it mounts (create-vs-emit race); answer with
  // whatever we last opened for this palette.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForToolsetPopoverContentRequests((requestedToolsetId) => {
      if (requestedToolsetId !== toolset.id) {
        return;
      }
      // No open has happened yet (a prewarmed popover requesting on mount): stay silent — an answer
      // would masquerade as an open and reveal a popover nobody asked for.
      const lastPayload = lastPopoverPayloadRef.current;
      if (!lastPayload) {
        return;
      }
      // Replay the anchor too. This path IS the cold-open path (the first emit raced the webview's
      // subscription), so dropping the anchor here left exactly the opens that needed the
      // post-resize reposition without it.
      void setToolsetPopoverContent(toolset.id, lastPayload.content, lastPayload.anchor).catch(() => undefined);
    })
      .then((cleanup) => {
        unlisten = cleanup;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, [toolset.id]);

  // A pointer-down anywhere in this palette that isn't a direct popover toggle dismisses any open
  // popover ("click elsewhere closes it"). A primary press on the button that owns the open flyout
  // (a command flyout button or a distribute mode button) is a closing press: it closes that flyout
  // through the same dismissal and is recorded, so the button's own handler, which runs after this
  // capture listener, arms no hold and invokes nothing. Only the colour swatch is excluded, so clicking
  // it toggles/swaps its popover directly. Every flyout owner, distribute mode buttons included, is NOT
  // excluded: a short click executes its primary command, so a press that is not a confirmed closing
  // press must dismiss any open flyout, its own included, and never leave a chooser open. If a user
  // long-holds, the new popover's later opening timestamp and fresh generation protect it from this
  // dismissal. The popover lives in its own window, so its own clicks never reach this listener.
  useEffect(() => {
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      flyoutClosingPressRef.current = undefined;
      if (customizeThisPaletteRef.current) {
        return;
      }
      const target = event.target;
      const owner = target instanceof Element ? target.closest<HTMLElement>("[data-toolbar-flyout-owner]") : null;
      const flyoutId = owner?.dataset.toolbarFlyoutOwner;
      if (event.button === 0 && flyoutId && closeFlyoutForOwnerPress(flyoutId)) {
        flyoutClosingPressRef.current = { press: event, flyoutId };
        return;
      }
      if (target instanceof Element && target.closest(".toolbar-color-trigger")) {
        return;
      }
      dismissPaletteFlyouts();
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () => window.removeEventListener("pointerdown", handlePointerDown, true);
  }, []);

  const hidePaletteWindow = (event: ReactMouseEvent<HTMLButtonElement> | PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    // The macOS dot closes on press (pointerdown); the click that ends that same press must not
    // close a second time. The press is recorded by its time on this button, and a pointer click
    // (detail > 0) is ignored only within PRESS_CLICK_LIMIT_MS of it: a press whose click never
    // came (pointercancel, or the window hid first) cannot swallow a later real click. Every click
    // clears the record. Keyboard activation (Enter or Space) is a click with detail 0, so it
    // always closes; so does the Windows ×, which closes only on click.
    const PRESS_CLICK_LIMIT_MS = 1000;
    const button = event.currentTarget as HTMLButtonElement & { closePressedAt?: number };
    if (event.type === "pointerdown") {
      button.closePressedAt = event.timeStamp;
    } else {
      const pressedAt = button.closePressedAt;
      button.closePressedAt = undefined;
      if (event.detail > 0 && pressedAt !== undefined) {
        const sincePress = event.timeStamp - pressedAt;
        if (sincePress >= 0 && sincePress <= PRESS_CLICK_LIMIT_MS) return;
      }
    }
    void closeToolsetWindow(toolset.id).catch(() => undefined);
  };

  const startDragFromPaletteSurface = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || event.isPrimary === false || customizeThisPaletteRef.current) {
      return;
    }

    // Scrollbar presses target their scroll owner: the content scroller or a nested inspector
    // panel. Leave those to the webview. Every other background press must still drag: on
    // Windows the input-focus lease (isPaletteWindowDragPress) defers its keyboard hand-back
    // to the end of that drag.
    if (isScrollOwnerPress(event.target)) return;

    if ((event.target as HTMLElement).closest("button, select, input, textarea, [data-palette-control]") ||
      (shellRef.current && disabledControlAtPointer(shellRef.current, event.nativeEvent))) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    beginPaletteWindowDrag(event.clientX, event.clientY, event.pointerId);
  };

  const startMouseDragFromPaletteSurface = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || customizeThisPaletteRef.current || dragRef.current?.pointerId !== undefined) {
      return;
    }

    if (isScrollOwnerPress(event.target)) return;

    if ((event.target as HTMLElement).closest("button, select, input, textarea, [data-palette-control]") ||
      (shellRef.current && disabledControlAtPointer(shellRef.current, event.nativeEvent))) {
      return;
    }

    event.preventDefault();
    beginPaletteWindowDrag(event.clientX, event.clientY);
  };

  const startDragFromTitle = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || event.isPrimary === false) {
      return;
    }

    if ((event.target as HTMLElement).closest("button")) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    beginPaletteWindowDrag(event.clientX, event.clientY, event.pointerId);
  };

  const startMouseDragFromTitle = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || dragRef.current?.pointerId !== undefined) {
      return;
    }

    if ((event.target as HTMLElement).closest("button")) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    beginPaletteWindowDrag(event.clientX, event.clientY);
  };

  const beginPaletteWindowDrag = (
    grabX: number, grabY: number, pointerId?: number
  ) => {
    // One native entry point compensates for Windows IPC delay before handing off to the OS.
    // Keep the grab point window-local: screen coordinates times DPR fail across mixed-DPI monitors.
    // Geometry is still persisted only by the Rust WindowEvent::Moved handler.
    void startPaletteWindowDrag(grabX, grabY).catch(() => undefined);

    dragRef.current = { pointerId };
  };

  const stopPaletteWindowDrag = (event: PointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) {
      return;
    }

    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const stopPaletteWindowMouseDrag = () => {
    if (dragRef.current?.pointerId === undefined) {
      dragRef.current = null;
    }
  };

  useEffect(() => {
    const handleMouseUp = () => {
      stopPaletteWindowMouseDrag();
    };

    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mouseup", handleMouseUp);
    };
  });

  // Render the palette from a given set of groups — the controller passes an optimistic overlay while
  // a drop is settling, otherwise this is the authoritative `paletteGroups`.
  const renderPalette = (renderGroups: readonly ToolbarPaletteGroupModel[]) => {
    const renderItemGroups = renderGroups.map((group) => group.items);
    return (
      <ToolPalette
        platform={platform}
        groups={paletteCommandGroupsFromItemGroups(renderItemGroups)}
        itemGroups={renderItemGroups}
        gridLayout={toolset.gridLayout}
        activeTool={activeTool}
        toolsetId={toolset.id}
        mode="floating"
        contentGrip={false}
        orientation={toolset.gridLayout?.orientation ?? "vertical"}
        title={toolset.title}
        onRequestFlyout={openFlyoutPopover}
        isFlyoutClosingPress={isFlyoutClosingPress}
        onInvoke={invokeCommand}
        onInvokeToolChoice={invokeToolChoice}
        customize={customizeThisPalette ? { groupIds: renderGroups.map((group) => group.id) } : undefined}
        widgetState={{
          commandSpecs: allCommands,
          colorContextKey,
          documentKey,
          currentZoom,
          currentObjectColor: currentTextStyle.color,
          currentArtStyle,
          currentArtStyleTarget,
          currentMoleculeInspector,
          currentSelection,
          currentMolecularInspector,
          molecularInspectorBusy,
          molecularInspectorStale,
          currentTextStyle,
          currentTextScript,
          onColorPickerOpenChange: setColorPickerOpen,
          onRequestColorPopover: openColorPopover,
          onArtStylePreview: previewCommand,
          onArtStyleCommit: commitPreviewCommand,
          onArtStyleCancel: cancelPreviewCommand,
          onMoleculeInspectorPreview: previewCommand,
          onMoleculeInspectorCommit: commitPreviewCommand,
          onMoleculeInspectorCancel: cancelPreviewCommand,
          onMolecularInspectorCopy: molecularInspectorCopy,
          onMolecularInspectorChangeInterpretation: molecularInspectorChangeInterpretation,
          onInvoke: invokeCommand
        }}
      />
    );
  };

  // The Table section lives in the Drawn Structure Settings inspector window and exists only while a
  // table is selected. Availability comes from the same command specs the toolbars use.
  const tableInspector = toolsetId === drawnStructureSettingsToolsetId
    ? createTableInspectorModel(currentTable, (commandId) => commandOverrides.get(commandId))
    : undefined;
  // Older broadcasts can omit the selection classification. A table snapshot with no molecule
  // targets still suffices to avoid a stack of disabled molecule settings above the Table section.
  const tableOnly = tableInspector && (currentSelection
    ? currentSelection.objectTypes.length === 1 && currentSelection.objectTypes[0] === "table"
    : !currentMoleculeInspector?.targets.moleculeObjectIds.length);

  useEffect(() => {
    if (platform !== "windows") return;
    if (customizeThisPalette) {
      void setPaletteCommandHitBoxes([], []).catch(() => undefined);
      return;
    }
    const body = bodyRef.current;
    if (!body) return;
    return observePaletteHitBoxes(body, setPaletteCommandHitBoxes, refresh =>
      listenCurrentWindowEvent("chemdraft://palette-command-hit-boxes-refresh", refresh));
  }, [platform, toolsetId, customizeThisPalette]);

  // Selection/spec broadcasts replace state objects, not this native registration.
  // Observer cleanup never clears a live window; only teardown/customize does.
  useEffect(() => () => {
    if (platform === "windows") void setPaletteCommandHitBoxes([], []).catch(() => undefined);
  }, [platform]);

  const paletteName = toolset.title.replace(/ Toolbar$/, "");

  return (
    <main
      ref={shellRef}
      className="palette-window-shell"
      aria-label={`ChemDraft floating ${toolset.title}`}
      data-toolset-id={toolset.id}
      data-resizable={resizable || undefined}
      data-fixed-toolbar={fixedToolbar || undefined}
      data-palette-drag-surface={customizeThisPalette ? undefined : "true"}
      onPointerDown={startDragFromPaletteSurface}
      onPointerUp={stopPaletteWindowDrag}
      onPointerCancel={stopPaletteWindowDrag}
      onLostPointerCapture={stopPaletteWindowDrag}
      onMouseDown={startMouseDragFromPaletteSurface}
      onMouseUp={stopPaletteWindowMouseDrag}
    >
      {/* Undecorated window chrome: a slim grip rail down the left edge, never a title row, so a
          fixed toolbar is as tall as its rows. It holds the close button at the top and the grip
          dots below it; a press anywhere on the rail but the button drags the window. The name
          stays in the DOM, visually hidden, alongside the shell's aria-label. */}
      <div
        className="palette-title"
        data-platform={platform}
        data-palette-title-drag-surface="true"
        data-palette-window-grip="true"
        onPointerDown={startDragFromTitle}
        onPointerUp={stopPaletteWindowDrag}
        onPointerCancel={stopPaletteWindowDrag}
        onLostPointerCapture={stopPaletteWindowDrag}
        onMouseDown={startMouseDragFromTitle}
        onMouseUp={stopPaletteWindowMouseDrag}
      >
        {platform === "windows" ? (
          // Windows: a visible "×" (top of the grip rail) that closes on release, so pressing and
          // dragging off cancels. The press only stops propagation so it never starts a drag.
          <button
            className="palette-close-button palette-close-button--end"
            type="button"
            title="Close"
            aria-label={`Close ${paletteName}`}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={hidePaletteWindow}
          >
            <span aria-hidden="true">×</span>
          </button>
        ) : (
          <button
            className="palette-close-button"
            type="button"
            title={`Hide ${toolset.title}`}
            aria-label={`Hide ${toolset.title}`}
            // macOS takes presses in a resizable window's top-left corner for native resizing
            // (App.css moves this dot clear of it); fixed toolbars and Linux keep the corner dot.
            data-resize-corner-inset={platform === "macos" && !fixedToolbar ? "macos" : undefined}
            onPointerDown={hidePaletteWindow}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={hidePaletteWindow}
          />
        )}
        <span className="palette-title-label">{paletteName}</span>
      </div>
      <div className="palette-window-content" ref={bodyRef}>
        {customizeThisPalette ? (
          <ToolbarCustomizeController
            toolsetId={toolset.id}
            groups={paletteGroups}
            onEdit={(edit) => sendToolsetLayoutEdit({ toolsetId: toolset.id, edit })}
          >
            {(effectiveGroups) => (
              <>
                {renderPalette(effectiveGroups)}
                <CustomizeBar
                  maxWidth={customizeBarMaxWidth}
                  onDone={() => void sendToolsetLayoutEdit({ toolsetId: toolset.id, edit: { kind: "exitCustomize" } }).catch(() => undefined)}
                  onRestoreDefaults={() => void sendToolsetLayoutEdit({ toolsetId: toolset.id, edit: { kind: "resetToolset" } }).catch(() => undefined)}
                />
                <GalleryTray
                  commands={galleryCommands}
                  widgets={galleryWidgets}
                  presentItemIds={new Set(effectiveGroups.flatMap((group) => group.items.map((item) => item.id)))}
                />
              </>
            )}
          </ToolbarCustomizeController>
        ) : (
          tableOnly ? null : renderPalette(paletteGroups)
        )}
        {tableInspector ? <TableInspectorSections model={tableInspector} onInvoke={invokeCommand} /> : null}
      </div>
    </main>
  );
}

function TableInspectorSections({ model, onInvoke }: { model: TableInspectorModel; onInvoke: (commandId: string) => void }) {
  const renderControl = (control: TableInspectorControl) => {
    const blockPointer = (event: PointerEvent) => event.stopPropagation();
    switch (control.kind) {
      case "readout":
        return (
          <div className="molecule-inspector-field" key={control.id} data-table-control={control.id}>
            <span>{control.label}</span>
            <span>{control.value}</span>
            {control.disabledReason ? <span className="molecule-inspector-empty-message">{control.disabledReason}</span> : null}
          </div>
        );
      case "toggle":
      case "button":
        return (
          <div className={control.kind === "toggle" ? "molecule-inspector-effect-row" : "molecule-inspector-template-actions"} key={control.id}>
            <button
              type="button"
              className={[
                "toolbar-text-button",
                control.kind === "button" ? "molecule-inspector-template-button" : "",
                control.kind === "toggle" && control.pressed ? "active" : ""
              ].filter(Boolean).join(" ")}
              aria-pressed={control.kind === "toggle" ? control.pressed : undefined}
              disabled={control.disabledReason !== undefined}
              title={control.disabledReason}
              data-command-id={control.commandId}
              data-table-control={control.id}
              data-palette-control="true"
              onPointerDown={blockPointer}
              onClick={() => onInvoke(control.commandId)}
            >
              {control.label}
            </button>
          </div>
        );
      case "segmented":
        return (
          <div className="molecule-inspector-field" role="group" aria-label={control.label} key={control.id} data-table-control={control.id}>
            <span>{control.label}</span>
            <div className="molecule-inspector-effect-row">
              {control.choices.map((choice) => (
                <button
                  type="button"
                  key={choice.id}
                  className={["toolbar-text-button", choice.selected ? "active" : ""].filter(Boolean).join(" ")}
                  aria-pressed={choice.selected}
                  disabled={choice.disabledReason !== undefined}
                  title={choice.disabledReason}
                  data-command-id={choice.commandId}
                  data-palette-control="true"
                  onPointerDown={blockPointer}
                  onClick={() => onInvoke(choice.commandId)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </div>
        );
    }
  };
  return (
    <div className="molecule-inspector-controls table-inspector-controls" role="group" aria-label="Table" data-table-inspector={model.tableId}>
      {model.sections.map((section) => (
        <div className="molecule-inspector-section" key={section.id} data-table-inspector-section={section.id}>
          <span className="molecule-inspector-target-label">{section.title}</span>
          {section.controls.map(renderControl)}
        </div>
      ))}
    </div>
  );
}
