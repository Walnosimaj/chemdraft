import { EXPORT_PREVIEW_STORAGE_KEY, loadExportPreviewEnabled } from "../exportPreviewSettings";
import type { AnalysisReport } from "@chemdraft/analysis-core";
import type { NativeTextStyle, TextSpan } from "@chemdraft/chem-core";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import type { tableInspectorSnapshot } from "../tableCommands";
import type { ToolsetDefinition } from "@chemdraft/toolset-registry";
import type { ArtInspectorEffectKind, ArtInspectorModel, ArtInspectorPaintTarget } from "../artInspectorModel";
import type { CommandSpec } from "../commands";
import type { MoleculeInspectorModel } from "../moleculeInspectorModel";
import type { ToolbarSelectionModel } from "../toolbars/toolbarSelectionKind";
import { isSpin3dSettings, type Spin3dSettings } from "../spin3dSettings";
import { isCompoundLayoutSettings, COMPOUND_LAYOUT_STORAGE_KEY, loadCompoundLayoutSettings, type CompoundLayoutSettings } from "../compoundLayoutSettings";
import { isDrawingSettings, DRAWING_SETTINGS_STORAGE_KEY, loadDrawingSettings, type DrawingSettings } from "../drawingSettings";
import { ELECTRON_MARK_EDITING_STORAGE_KEY, loadDirectElectronMarkEditing } from "../electronMarkEditingSettings";
import { isKeybindingSettings, KEYBINDING_SCHEME, type KeybindingSettings } from "../keybindingSettings";
import { migrateLegacyToolsetIds } from "../toolbars/legacyToolsetIds";
import { listenCurrentWindowEvent, listenTauriEvent, listenWindowEvent, safeTauriWindowListen } from "./tauriEvents";
import type { ToolbarToolChoiceClaim } from "./toolbarToolChoice";
import { linuxDrawnContentScale, paletteFitPayload } from "./paletteDrawRatio";
import {
  contentPhysicalSize, type PopoverFrameInsets, type PopoverPlacementAnchor, type PopoverWorkArea
} from "./popoverPlacement";
import {
  compareToolsetPopoverOpenings, type AcceptedToolsetPopoverOpening, type ToolsetPopoverDismissPayload,
  type ToolsetPopoverOpening, type ToolsetFlyoutClosedNotice
} from "./flyoutOpeningRule";

export { compareToolsetPopoverOpenings } from "./flyoutOpeningRule";
export {
  contentPhysicalSize, drawnWindowLogicalSize, linuxPopoverCssCap, placePopoverForOpening, placePopoverInWorkArea,
  placePopoverWindow, popoverAnchorProbe, popoverLogicalSize, popoverScreenAnchor, POPOVER_NATIVE_MIN_LOGICAL_SIZE,
  type PopoverFrameInsets, type PopoverPlacement, type PopoverPlacementAnchor, type PopoverWorkArea
} from "./popoverPlacement";
export type { AcceptedToolsetPopoverOpening, ToolsetPopoverDismissPayload, ToolsetPopoverOpening } from "./flyoutOpeningRule";
export {
  confirmedDrawRatio, drawRatioNeedsConfirmation, linuxDocumentContentScale, linuxDrawnContentScale, linuxPalettePixelRatio,
  linuxReadingPixelRatio,
  measurePaletteDrawRatio, paletteAvailableHeight, paletteFitPayload, sameDrawRatio, sameLinuxPixelRatio,
  type DrawRatioReading,
  type PaletteFitPayload
} from "./paletteDrawRatio";

import { isDocumentZoomState, type DocumentZoomState } from "../documentZoom";

export const TOOLSET_ZOOM_EVENT = "chemdraft://toolset-zoom";
export const TOOLSET_ZOOM_REQUEST_EVENT = "chemdraft://toolset-zoom-request";

/** Small viewport-only channel: wheel zoom must not retransmit inspector reports. */
export async function broadcastToolsetZoom(payload: DocumentZoomState): Promise<void> {
  if (!isDocumentZoomState(payload)) return;
  dispatchDomToolsetEvent(TOOLSET_ZOOM_EVENT, payload);
  if (isDesktopRuntime()) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(TOOLSET_ZOOM_EVENT, payload);
  }
}
export async function requestToolsetZoom(): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_ZOOM_REQUEST_EVENT, {});
  if (isDesktopRuntime()) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(TOOLSET_ZOOM_REQUEST_EVENT);
  }
}
export async function listenForToolsetZoom(handler: (state: DocumentZoomState) => void): Promise<Unlisten> {
  const receive = (value: unknown) => { if (isDocumentZoomState(value)) handler(value); };
  const stopDom = listenForDomToolsetEvent(TOOLSET_ZOOM_EVENT, event => receive(event.detail));
  if (!isDesktopRuntime()) return stopDom;
  try {
    const stopNative = await listenTauriEvent(TOOLSET_ZOOM_EVENT, event => receive(event.payload));
    return () => { stopDom(); stopNative(); };
  } catch (error) { stopDom(); throw error; }
}
export async function listenForToolsetZoomRequests(handler: () => void): Promise<Unlisten> {
  const stopDom = listenForDomToolsetEvent(TOOLSET_ZOOM_REQUEST_EVENT, handler);
  if (!isDesktopRuntime()) return stopDom;
  try {
    const stopNative = await listenTauriEvent(TOOLSET_ZOOM_REQUEST_EVENT, handler);
    return () => { stopDom(); stopNative(); };
  } catch (error) { stopDom(); throw error; }
}

export const PALETTE_COMMAND_EVENT = "chemdraft://palette-command";
export const PALETTE_COMMAND_PREVIEW_EVENT = "chemdraft://palette-command-preview";
export const PALETTE_COMMAND_COMMIT_EVENT = "chemdraft://palette-command-commit";
export const PALETTE_COMMAND_CANCEL_EVENT = "chemdraft://palette-command-cancel";
/**
 * The Molecular Inspector's two actions, travelling from a detached palette back to the main window.
 *
 * Their own channel because the command channel carries `{ commandId }` and nothing else, and both of
 * these need an argument — WHICH copy, WHICH interpretation. Without it the detached palette had no
 * way to send them at all, so `PaletteWindow` simply did not forward the handlers: Copy rendered
 * "Copied" with an empty clipboard, and the interpretation select accepted changes that went nowhere.
 * The web-preview path supplied the callbacks directly and worked, which is why it survived review —
 * the broken path is the one the desktop actually ships (`shouldDefaultToNativePalettes()`).
 */
export const PALETTE_INSPECTOR_ACTION_EVENT = "chemdraft://palette-inspector-action";
export const DOM_COMMAND_EVENT = "chemdraft:native-command";
export const TOOLSET_WINDOW_STATE_EVENT = "chemdraft://toolset-window-state";
export const TOOLSET_ACTIVE_TOOL_EVENT = "chemdraft://toolset-active-tool";
export const TOOLSET_ACTIVE_TOOL_REQUEST_EVENT = "chemdraft://toolset-active-tool-request";
export const TOOLSET_TEXT_STYLE_EVENT = "chemdraft://toolset-text-style";
export const TOOLSET_TEXT_STYLE_REQUEST_EVENT = "chemdraft://toolset-text-style-request";
export const PALETTE_POINTER_EVENT = "chemdraft://palette-pointer";
export const PALETTE_POINTER_LEAVE_EVENT = "chemdraft://palette-pointer-leave";
export const TOOLSET_LAYOUT_STATE_EVENT = "chemdraft://toolset-layout-state";
export const TOOLSET_LAYOUT_STATE_REQUEST_EVENT = "chemdraft://toolset-layout-state-request";
export const TOOLSET_LAYOUT_EDIT_EVENT = "chemdraft://toolset-layout-edit";
export const TOOLSET_COMMAND_SPECS_EVENT = "chemdraft://toolset-command-specs";
export const TOOLSET_COMMAND_SPECS_REQUEST_EVENT = "chemdraft://toolset-command-specs-request";
export const TOOLSET_DEFINITIONS_EVENT = "chemdraft://toolset-definitions";
export const TOOLSET_DEFINITIONS_REQUEST_EVENT = "chemdraft://toolset-definitions-request";
export const TOOLSET_CUSTOMIZE_MODE_EVENT = "chemdraft://toolset-customize-mode";
export const TOOLSET_CUSTOMIZE_MODE_REQUEST_EVENT = "chemdraft://toolset-customize-mode-request";
export const PALETTE_TOOLTIP_SHOW_EVENT = "chemdraft://palette-tooltip-show";
export const PALETTE_TOOLTIP_HIDE_EVENT = "chemdraft://palette-tooltip-hide";
export const TOOLSET_TOOLTIP_WINDOW_KIND = "toolsetTooltip";
export const DEFAULT_TOOLSET_ID = "core.main";

export interface ToolsetWindowPosition {
  x: number;
  y: number;
}

export interface ToolsetWindowSize {
  width: number;
  height: number;
}

export interface ToolsetWindowState {
  toolsetId: string;
  open: boolean;
  focused: boolean;
  position?: ToolsetWindowPosition;
}

export interface ToolsetCommandPayload {
  commandId: string;
  /**
   * The document (`ToolsetTextStylePayload.documentKey`) a palette value was set for. The main window drops the
   * command when another document is active by the time it arrives (palette-value-applies-to-other-tab). Absent
   * for tools, menus and shortcuts, which always run on the active document.
   */
  documentKey?: string;
}

export type PaletteCommandPayload = ToolsetCommandPayload;
export type ToolsetActiveToolPayload = ToolsetCommandPayload;

export interface ToolsetTextStylePayload {
  currentTable?: ReturnType<typeof tableInspectorSnapshot>;
  colorContextKey?: string;
  /**
   * The active document instance (its tab, renewed when New or Open replaces it). An open colour chooser or
   * popover in a palette closes when it changes (bond-color-chooser-recolors-other-tab).
   */
  documentKey?: string;
  currentTextStyle: NativeTextStyle;
  currentTextScript: TextSpan["script"];
  currentArtStyle?: ToolsetArtStylePayload;
  currentArtStyleTarget?: ToolsetArtPaintTarget;
  currentMoleculeInspector?: ToolsetMoleculeInspectorPayload;
  /** Selection classification for variant-swapping widgets; absent in older payloads. */
  currentSelection?: ToolbarSelectionModel;
  /**
   * The latest analysis report, for the Molecular Inspector palette.
   *
   * Safe to send over Tauri's event channel, which is JSON: `buildAnalysisReport` has already rendered
   * every distribution into a table of strings, so no typed array reaches this boundary. An
   * `AnalysisRun` would NOT survive the trip — its positions and intensities are `Float64Array`.
   */
  currentMolecularInspector?: AnalysisReport;
  molecularInspectorBusy?: boolean;
  molecularInspectorStale?: boolean;
}

export interface ToolsetCommandSpecsPayload {
  commands: CommandSpec[];
}

export interface ToolsetDefinitionsPayload {
  /** Plugin toolset DEFINITIONS (structure: groups/items/title). Core toolsets are static in every
   *  palette webview; only runtime plugin contributions need to travel over this channel. */
  toolsets: ToolsetDefinition[];
}

/** Stable semantic fingerprint for command snapshots. Array order is intentionally significant
 *  (gallery/shortcut precedence); object insertion order and fresh array identities are not. */
export function toolsetCommandSpecsSignature(commands: readonly CommandSpec[]): string {
  return JSON.stringify(commands.map((command) => [
    command.id,
    command.title,
    command.source ?? null,
    command.pluginId ?? null,
    command.category ?? null,
    command.description ?? null,
    command.requiredPermissions ? [...command.requiredPermissions].sort() : null,
    command.defaultShortcut ?? null,
    command.enabled ?? null,
    command.icon,
    command.assetName ?? null,
    command.shortcut ?? null,
    command.shortcutLabel ?? null,
    command.disabledReason ?? null
  ]));
}

export type ToolsetArtPaintTarget = ArtInspectorPaintTarget;
export type ToolsetArtStylePayload = ArtInspectorModel;
export type ToolsetMoleculeInspectorPayload = MoleculeInspectorModel;

type Unlisten = () => void;

export function isDesktopRuntime(): boolean {
  const candidate = globalThis as typeof globalThis & {
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: unknown;
  };

  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

/** Atomically publish command and native-chooser bounds to this palette/popover. */
export async function setPaletteCommandHitBoxes(
  boxes: readonly { x: number; y: number; width: number; height: number }[],
  chooserRects: readonly { x: number; y: number; width: number; height: number }[] = []
): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_palette_command_hit_boxes", {
    boxes: [...boxes, ...chooserRects.map(rect => ({ ...rect, nativeChooser: true }))]
  });
}

export function createPaletteCommandPayload(commandId: string): PaletteCommandPayload {
  return createToolsetCommandPayload(commandId);
}

export function createToolsetCommandPayload(commandId: string, documentKey?: string): ToolsetCommandPayload {
  return documentKey === undefined ? { commandId } : { commandId, documentKey };
}

/**
 * Whether a palette command was set for a document that is no longer the active one. A command without a document
 * key (a tool, a menu, a shortcut, an older caller) is never stale.
 */
export function isToolsetCommandForOtherDocument(documentKey: string | undefined, activeDocumentKey: string): boolean {
  return documentKey !== undefined && documentKey !== activeDocumentKey;
}

export function createToolsetActiveToolPayload(commandId: string): ToolsetActiveToolPayload {
  return createToolsetCommandPayload(commandId);
}

export function createToolsetTextStylePayload(
  currentTextStyle: NativeTextStyle,
  currentTextScript: TextSpan["script"] = "normal",
  currentArtStyle?: ToolsetArtStylePayload,
  currentArtStyleTarget: ToolsetArtPaintTarget = "fill",
  currentMoleculeInspector?: ToolsetMoleculeInspectorPayload,
  currentSelection?: ToolbarSelectionModel,
  currentMolecularInspector?: AnalysisReport,
  molecularInspectorBusy = false,
  molecularInspectorStale = false,
  currentTable?: ReturnType<typeof tableInspectorSnapshot>,
  colorContextKey?: string,
  documentKey?: string
): ToolsetTextStylePayload {
  return {
    currentTable,
    currentTextStyle,
    currentTextScript,
    ...(colorContextKey !== undefined ? { colorContextKey } : {}),
    ...(documentKey !== undefined ? { documentKey } : {}),
    ...(currentArtStyle ? { currentArtStyle, currentArtStyleTarget } : {}),
    ...(currentMoleculeInspector ? { currentMoleculeInspector } : {}),
    ...(currentSelection ? { currentSelection } : {}),
    ...(currentMolecularInspector ? { currentMolecularInspector } : {}),
    ...(molecularInspectorBusy ? { molecularInspectorBusy } : {}),
    ...(molecularInspectorStale ? { molecularInspectorStale } : {})
  };
}

export function createToolsetWindowStatePayload(
  toolsetId: string,
  open: boolean,
  focused = false,
  position?: ToolsetWindowPosition
): ToolsetWindowState {
  return { toolsetId, open, focused, position };
}

/** Title/size for a palette window, supplied from the TS toolbar registry so Rust doesn't read the
 *  manifest. Size is a starting point; PaletteWindow resizes to fit content. */
export interface ToolsetWindowGeometry {
  title: string;
  width: number;
  height: number;
  /** Default top-left for a first-ever placement (JS staggers by registry order). */
  x: number;
  y: number;
}

export async function openToolsetWindow(
  toolsetId: string,
  geometry?: ToolsetWindowGeometry
): Promise<ToolsetWindowState> {
  if (!isDesktopRuntime()) {
    return createToolsetWindowStatePayload(toolsetId, false);
  }

  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ToolsetWindowState>("open_toolset_window", { toolsetId, window: geometry });
}

export async function closeToolsetWindow(toolsetId: string): Promise<ToolsetWindowState> {
  return invokeToolsetWindow("close_toolset_window", toolsetId);
}

export type ToolsetPopoverFocusMode = "preserve" | "focus";

const TOOLSET_POPOVER_RELEASE_EVENT = "chemdraft://toolset-popover-release";
let stopPopoverRelease: (() => void) | undefined;
function observePopoverOpeningRelease(toolsetId: string): void {
  stopPopoverRelease?.();
  const stop = () => {
    window.removeEventListener("pointerup", release, true);
    window.removeEventListener("pointercancel", stop, true);
    window.clearTimeout(timeout);
    if (stopPopoverRelease === stop) stopPopoverRelease = undefined;
  };
  const release = () => {
    stop();
    const releasedAt = toolsetPopoverTimestamp();
    void import("@tauri-apps/api/event").then(({ emit }) =>
      emit(TOOLSET_POPOVER_RELEASE_EVENT, { toolsetId, releasedAt })).catch(() => undefined);
  };
  const timeout = window.setTimeout(stop, 30_000);
  stopPopoverRelease = stop;
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", stop, true);
}

export async function listenForToolsetPopoverRelease(
  handler: (payload: { toolsetId: string; releasedAt: number }) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<{ toolsetId: string; releasedAt: number }>(TOOLSET_POPOVER_RELEASE_EVENT,
    event => handler(event.payload));
}

/**
 * Opens (or repositions) a palette's popover in its own little floating window so it can
 * overflow the palette and float over the document — the native way (a webview can't paint
 * outside its own window). `x`/`y` are logical screen coordinates for the popover's top-left,
 * computed by the palette from its own window position + the trigger's client rect.
 */
export async function openToolsetPopoverWindow(
  toolsetId: string,
  kind: string,
  x: number,
  y: number,
  focusMode: ToolsetPopoverFocusMode = "focus"
): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  if (kind === "flyout") observePopoverOpeningRelease(toolsetId);
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_toolset_popover", { toolsetId, kind, x, y, focusMode });
}

/**
 * Builds a palette's popover window hidden, ahead of any press that needs it. The cold build (a
 * fresh webview loading the app bundle) is what made the first flyout/color open slow; prewarming at
 * palette startup moves that cost off the interaction, so every visible open takes the warm path.
 */
export async function prewarmToolsetPopoverWindow(toolsetId: string): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("prewarm_toolset_popover", { toolsetId }).catch(() => undefined);
}

/**
 * Builds the shared tooltip window hidden. Palettes call this once they have painted rather than
 * Rust building it at launch, so no hidden window is created ahead of the palettes themselves.
 * Idempotent: every palette asks and only the first ask builds.
 */
export async function prewarmToolsetTooltipWindow(): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("prewarm_toolset_tooltip").catch(() => undefined);
}

export async function closeToolsetPopoverWindow(toolsetId: string, openedAt: number | undefined, generation?: number): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const opening = { openedAt, generation };
  const hasNewerOpening = () => {
    const current = latestToolsetPopoverOpenings.get(toolsetId);
    return current !== undefined && compareToolsetPopoverOpenings(current, opening) > 0;
  };
  // Content registers only after native open completes. Cleanup may close its pending replacement
  // while the previous opening is still registered, so only a strictly newer opening blocks it.
  if (hasNewerOpening()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  // Importing is asynchronous too. Validate immediately before sending the destructive IPC.
  if (hasNewerOpening()) return;
  await invoke("close_toolset_popover", { toolsetId }).catch(() => undefined);
  if (openedAt !== undefined) await notifyToolsetPopoverClosed(toolsetId, openedAt, generation);
  if (!hasNewerOpening()) latestToolsetPopoverOpenings.delete(toolsetId);
}

function toolsetPopoverWindowLabel(toolsetId: string): string {
  return `toolset-popover-${toolsetId.replaceAll(".", "-")}`;
}

function toolsetWindowLabel(toolsetId: string): string {
  // Match toolset_window_label in the native window manager.
  return `toolset-${toolsetId.replace(/[^a-zA-Z0-9]/gu, "-")}`;
}

/** A DOM blur has no related target when focus crosses native webviews. */
export async function isToolsetPopoverFocusTransfer(toolsetId: string, includeOwner: boolean): Promise<boolean> {
  if (!isDesktopRuntime()) return false;
  const [{ invoke }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/core"), import("@tauri-apps/api/window")
  ]);
  const focused = await invoke<string | null>("list_toolset_window_states", { foregroundOnly: true });
  return focused !== null && (focused === toolsetPopoverWindowLabel(toolsetId) ||
    (includeOwner && (focused === getCurrentWindow().label || focused === toolsetWindowLabel(toolsetId))));
}

/** OS deactivation and native hides need not pass through the renderer's close notification. */
export async function isToolsetPopoverVisible(toolsetId: string): Promise<boolean> {
  if (!isDesktopRuntime()) return false;
  const { Window } = await import("@tauri-apps/api/window");
  const popover = await Window.getByLabel(toolsetPopoverWindowLabel(toolsetId));
  return popover ? popover.isVisible().catch(() => false) : false;
}

/** Subscribe on the native window, not its renderer: destruction may never notify from JS.
 * Both events are supplied by Tauri on macOS and Windows. Attach before querying visibility. */
export async function listenForToolsetPopoverNativeClose(toolsetId: string, closed: () => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  const { Window } = await import("@tauri-apps/api/window");
  const popover = await Window.getByLabel(toolsetPopoverWindowLabel(toolsetId));
  if (!popover) { closed(); return () => undefined; }
  const listeners = ["tauri://close-requested", "tauri://destroyed"].map(name =>
    safeTauriWindowListen(popover, name, closed));
  const stop = () => listeners.forEach(listener => listener.stop());
  try {
    await Promise.all(listeners.map(listener => listener.attached));
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

const TOOLSET_POPOVER_CLOSED_EVENT = "chemdraft://toolset-popover-closed";
interface ToolsetPopoverClosedPayload { toolsetId: string; openedAt: number; generation?: number }

export async function notifyToolsetPopoverClosed(toolsetId: string, openedAt: number, generation?: number): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_POPOVER_CLOSED_EVENT, { toolsetId, openedAt, ...(generation === undefined ? {} : { generation }) }).catch(() => undefined);
}

export async function listenForToolsetPopoverClosed(handler: (payload: ToolsetPopoverClosedPayload) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<ToolsetPopoverClosedPayload>(TOOLSET_POPOVER_CLOSED_EVENT, event => handler(event.payload));
}

/** Query the OS: click-away and app deactivation can hide a picker outside its owner's state. */
export async function isToolsetPopoverWindowVisible(toolsetId: string): Promise<boolean> {
  if (!isDesktopRuntime()) return false;
  const { Window } = await import("@tauri-apps/api/window");
  const popover = await Window.getByLabel(toolsetPopoverWindowLabel(toolsetId));
  return popover ? popover.isVisible() : false;
}

/** Route param identifying a palette popover webview (see App.tsx / PalettePopoverWindow). */
export const TOOLSET_POPOVER_WINDOW_KIND = "toolsetPopover";

/** Broadcast that any open palette popover (e.g. the colour picker) should dismiss itself. */
export const TOOLSET_POPOVER_DISMISS_EVENT = "chemdraft://dismiss-toolset-popovers";

/** Epoch-based monotonic time, comparable between the document and utility webviews. */
export function toolsetPopoverTimestamp(): number {
  return performance.timeOrigin + performance.now();
}

let popoverGeneration = 0;
// Owner-local identities are recorded synchronously, before content delivery can yield to a close.
// Replays of an older opening must not make its delayed close current again.
const latestToolsetPopoverOpenings = new Map<string, ToolsetPopoverOpening>();
/** Allocate once at the originating press; startup replays retain this sequence. */
export function newToolsetPopoverOpening(): Required<ToolsetPopoverOpening> {
  return { openedAt: toolsetPopoverTimestamp(), generation: ++popoverGeneration };
}

/**
 * Ask any open palette popover window to close. The document window and the palettes fire this on
 * a pointer-down anywhere that isn't the popover itself (a popover lives in its own window, so its
 * own clicks never reach these emitters) — giving the popover "stays while you click inside it,
 * closes when you click anything else" behaviour without depending on macOS key-window semantics.
 * Pass the press timestamp before starting IPC; omit it for an unconditional dismissal.
 */
export async function dismissToolsetPopovers(requestedAt?: number, reason?: "escape", openings?: ToolsetPopoverDismissPayload["openings"]): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_POPOVER_DISMISS_EVENT, requestedAt === undefined ? undefined : {
    requestedAt, ...(reason ? { reason } : {}), ...(openings ? { openings } : {})
  }).catch(() => undefined);
}

export async function listenForToolsetPopoverDismiss(handler: (payload?: ToolsetPopoverDismissPayload) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<ToolsetPopoverDismissPayload | undefined>(TOOLSET_POPOVER_DISMISS_EVENT, event => handler(event.payload));
}

/** One command in a flyout dropdown, snapshotted at open time so the popover window can render it. */
export interface ToolsetFlyoutCommandSnapshot {
  id: string;
  title: string;
  assetName?: string;
  icon?: string;
  enabled: boolean;
  active: boolean;
  disabledReason?: string;
  shortcutLabel?: string;
}

export interface ToolsetFlyoutSnapshot {
  id?: string;
  flyoutId: string;
  type?: "command-grid";
  title: string;
  columns?: number;
  commands: ToolsetFlyoutCommandSnapshot[];
  /**
   * "menu" (default): icon + label command list (shape/align/layer/…). "distribute": a plain-text
   * radio choice (Centers / Equal gaps) with no icon gutter — matches the icon-less layout the
   * inline toolbar-distribute-menu always used; without this the grid in the icon+label layout
   * places a lone icon-less label into the narrow icon column and it gets ellipsized.
   */
  variant?: "menu" | "distribute" | "bondStereo";
  keyboardOpen?: boolean;
}

/**
 * What a palette popover window should show. The window is content-agnostic (one per palette),
 * so opening the colour picker vs a flyout dropdown just swaps the content in the same window —
 * no per-kind windows to keep in sync, and no way for a stale kind to coexist.
 */
export type ToolsetPopoverContent = ToolsetPopoverOpening & (
  | { kind: "artColor" | "textColor"; effectKind?: ArtInspectorEffectKind }
  | { kind: "flyout"; flyout: ToolsetFlyoutSnapshot }
);

/** Where the popover's top-left belongs, in global logical coordinates. Rides the content
 *  push so the popover can re-assert it AFTER sizing itself: macOS anchors window resizes
 *  at the bottom-left, so a content-fit height change after Rust's set_position shoved the
 *  first open down by exactly the height delta. Size first, then position, then show —
 *  the order the tooltip window has always used. `flipY` (and `flipX` for a side-opening
 *  popover) is where its far edge goes when it does not fit on the preferred side, and `rect`
 *  is the control's own rectangle when the opener measured it; the popover keeps itself inside
 *  its anchor monitor's work area (`placePopoverForOpening`). */
export type ToolsetPopoverAnchor = PopoverPlacementAnchor;

export type ToolsetPopoverContentPayload = { toolsetId: string; anchor?: ToolsetPopoverAnchor } & ToolsetPopoverContent;
type ToolsetPopoverContentNotice = ToolsetPopoverContentPayload | (AcceptedToolsetPopoverOpening & { accepted: true });

const TOOLSET_POPOVER_CONTENT_EVENT = "chemdraft://toolset-popover-content";
const TOOLSET_POPOVER_CONTENT_REQUEST_EVENT = "chemdraft://toolset-popover-content-request";

/** Palette → popover: set what the popover window renders (its owner sends this on every open).
 *  The anchor lets the popover re-assert its position after content-fit resizing. */
export async function setToolsetPopoverContent(
  toolsetId: string,
  content: ToolsetPopoverContent,
  anchor?: ToolsetPopoverAnchor
): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const previous = latestToolsetPopoverOpenings.get(toolsetId);
  if (!previous || compareToolsetPopoverOpenings(content, previous) >= 0) {
    latestToolsetPopoverOpenings.set(toolsetId, { openedAt: content.openedAt, generation: content.generation });
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetPopoverContentPayload>(TOOLSET_POPOVER_CONTENT_EVENT, { toolsetId, anchor, ...content }).catch(
    () => undefined
  );
}

export async function listenForToolsetPopoverContent(
  handler: (payload: ToolsetPopoverContentPayload) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<ToolsetPopoverContentNotice>(TOOLSET_POPOVER_CONTENT_EVENT, ({ payload }) => {
    if (!("accepted" in payload)) handler(payload);
  });
}

/** Popover → keyboard router: publish the identity that the renderer actually accepted. */
export async function notifyToolsetPopoverContentAccepted(opening: AcceptedToolsetPopoverOpening): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetPopoverContentNotice>(TOOLSET_POPOVER_CONTENT_EVENT, { ...opening, accepted: true });
}

export async function listenForAcceptedToolsetPopoverContent(
  handler: (opening: AcceptedToolsetPopoverOpening) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<ToolsetPopoverContentNotice>(TOOLSET_POPOVER_CONTENT_EVENT, ({ payload }) => {
    if ("accepted" in payload) {
      const { accepted, ...opening } = payload;
      handler(opening);
    }
  });
}

/** Popover → palette: "I just mounted, resend my content" — closes the create-vs-emit startup race. */
export async function requestToolsetPopoverContent(toolsetId: string): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_POPOVER_CONTENT_REQUEST_EVENT, { toolsetId }).catch(() => undefined);
}

export async function listenForToolsetPopoverContentRequests(
  handler: (toolsetId: string) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<{ toolsetId: string }>(TOOLSET_POPOVER_CONTENT_REQUEST_EVENT, (event) =>
    handler(event.payload.toolsetId)
  );
}

/** Navigation stays in the focused document or palette; identify the open so delayed keys cannot
 * activate a different flyout in the reused popover window. */
export interface ToolsetFlyoutSession extends AcceptedToolsetPopoverOpening {
  flyoutId: string;
}
export interface ToolsetFlyoutCommandOpening extends ToolsetFlyoutSession {
  bondStereoSessionId?: string;
}
export interface ToolsetFlyoutKey extends ToolsetFlyoutSession {
  key: string;
  /** Document-owned E/Z navigation includes its exact session and reverse Tab. */
  sessionId?: string;
  shiftKey?: boolean;
}
const TOOLSET_FLYOUT_KEY_EVENT = "chemdraft://toolset-flyout-key";
const TOOLSET_FLYOUT_CLOSED_EVENT = "chemdraft://toolset-flyout-closed";
const TOOLSET_FLYOUT_OPENING_EVENT = "chemdraft://toolset-flyout-opening";

/** Palette → keyboard router: identify the opening before native IPC can delay its content. */
export async function notifyToolsetFlyoutOpening(opening: ToolsetFlyoutSession): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_FLYOUT_OPENING_EVENT, opening);
}

export async function listenForToolsetFlyoutOpening(handler: (opening: ToolsetFlyoutSession) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<ToolsetFlyoutSession>(TOOLSET_FLYOUT_OPENING_EVENT, event => handler(event.payload));
}

export async function sendToolsetFlyoutKey(payload: ToolsetFlyoutKey): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_FLYOUT_KEY_EVENT, payload);
}

export async function listenForToolsetFlyoutKeys(handler: (payload: ToolsetFlyoutKey) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<ToolsetFlyoutKey>(TOOLSET_FLYOUT_KEY_EVENT, event => handler(event.payload));
}

export async function notifyToolsetFlyoutClosed(payload: ToolsetFlyoutClosedNotice): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_FLYOUT_CLOSED_EVENT, payload);
}

export async function listenForToolsetFlyoutClosed(handler: (payload: ToolsetFlyoutClosedNotice) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<ToolsetFlyoutClosedNotice>(TOOLSET_FLYOUT_CLOSED_EVENT, event => handler(event.payload));
}

export interface BondStereoPopoverAction {
  sessionId: string;
  action: "geometry" | "flipped" | "keep" | "close";
}
const BOND_STEREO_POPOVER_ACTION_EVENT = "chemdraft://bond-stereo-popover-action";

export async function sendBondStereoPopoverAction(payload: BondStereoPopoverAction, opening?: ToolsetFlyoutCommandOpening): Promise<void> {
  if (!isDesktopRuntime()) return;
  if (payload.action !== "close") {
    if (opening?.bondStereoSessionId === payload.sessionId) {
      await routeToolsetCommand(payload.action, { flyoutOpening: opening });
    }
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(BOND_STEREO_POPOVER_ACTION_EVENT, payload);
}

export async function listenForBondStereoPopoverActions(handler: (payload: BondStereoPopoverAction) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => undefined;
  return listenTauriEvent<BondStereoPopoverAction>(BOND_STEREO_POPOVER_ACTION_EVENT, event => handler(event.payload));
}

export async function toggleSpin3dDebuggerWindow(): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("toggle_spin3d_debugger_window");
}

/** Route param identifying the Preferences webview (see App.tsx). */
export const PREFERENCES_WINDOW_KIND = "preferences";
/** Cross-window event carrying updated Spin 3D settings from Preferences → main. */
export const SPIN3D_SETTINGS_EVENT = "chemdraft://spin3d-settings";

export async function togglePreferencesWindow(): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("toggle_preferences_window");
}

/** Broadcast a settings change so the main document window updates live. localStorage is
 *  the source of truth across reloads; this event is the explicit live-sync channel (the
 *  cross-window `storage` event is unreliable in webviews and is not relied upon). */
export async function broadcastSpin3dSettings(settings: Spin3dSettings): Promise<void> {
  dispatchDomToolsetEvent(SPIN3D_SETTINGS_EVENT, settings);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<Spin3dSettings>(SPIN3D_SETTINGS_EVENT, settings);
}

export async function listenForSpin3dSettings(handler: (settings: Spin3dSettings) => void): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(SPIN3D_SETTINGS_EVENT, (event) => {
    if (isSpin3dSettingsPayload(event.detail)) handler(event.detail);
  });
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<Spin3dSettings>(SPIN3D_SETTINGS_EVENT, (event) => {
    if (isSpin3dSettingsPayload(event.payload)) handler(event.payload);
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

function isSpin3dSettingsPayload(payload: unknown): payload is Spin3dSettings {
  return isSpin3dSettings(payload);
}

/** Cross-window event carrying the updated keybinding scheme from Preferences → every window. */
export const KEYBINDING_SETTINGS_EVENT = "chemdraft://keybinding-settings";

/** Broadcast a keybinding-scheme change so every open window rebuilds its shortcut registry live.
 *  The native preference and local cache handle persistence; this event handles live updates. */
export async function broadcastKeybindingSettings(settings: KeybindingSettings): Promise<void> {
  dispatchDomToolsetEvent(KEYBINDING_SETTINGS_EVENT, settings);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<KeybindingSettings>(KEYBINDING_SETTINGS_EVENT, settings);
}

export async function listenForKeybindingSettings(
  handler: (settings: KeybindingSettings) => void
): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(KEYBINDING_SETTINGS_EVENT, (event) => {
    if (isKeybindingSettings(event.detail)) handler(event.detail);
  });
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<KeybindingSettings>(KEYBINDING_SETTINGS_EVENT, (event) => {
    if (isKeybindingSettings(event.payload)) handler(event.payload);
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

/** Keep native menu accelerators in step with the shortcut set and the user's custom keys. */
export async function pushKeybindingSchemeToNativeMenu(accelerators: Record<string, string | null> = {}): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_keybinding_scheme", { scheme: KEYBINDING_SCHEME, accelerators }).catch(error => console.error("Could not update menu shortcuts", error));
}

export async function listToolsetWindowStates(): Promise<ToolsetWindowState[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ToolsetWindowState[]>("list_toolset_window_states");
}

export async function loadToolsetLayoutState(): Promise<unknown | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<unknown | null>("load_toolset_customization_state").then((state) =>
    // Migrated on the way in, so a layout saved before the 2026-07-31 Molecule Inspector -> Drawn
    // Structure Settings rename still resolves. Without this the user's customized toolbar silently
    // reverts to default, which reads as data loss rather than a rename.
    state === null || state === undefined ? undefined : migrateLegacyToolsetIds(state)
  );
}

/**
 * Persist the full toolbar layout/customization state (visibility, order, user toolsets). JS owns
 * this now; Rust just writes the opaque JSON to disk. No-op off the desktop runtime.
 *
 * REJECTS on a native write failure rather than swallowing it: a silently-dropped save leaves the
 * user's customization looking saved but gone after relaunch. Callers own the save chain and decide
 * how to surface the failure (see MainWindow — it reports it on the status line and keeps the chain
 * alive for the next write).
 */
export async function saveToolsetLayoutState(state: unknown): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("save_toolset_customization_state", { state });
}

/** Load the working-document autosave envelope (see documentSession.ts). Undefined when there is
 *  none or off the desktop runtime. */
export async function loadDocumentSession(): Promise<unknown | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<unknown | null>("load_document_session").then((state) => state ?? undefined);
}

/** Persist the working-document autosave envelope. JS owns the shape; Rust writes the opaque
 *  JSON. No-op off the desktop runtime. */
let pendingDocumentSessionWrite: Promise<void> = Promise.resolve();

/** Autosave ignores a failed write (the previous session stays); `strict` rejects instead, for callers
 *  that are about to end the process and must know the document reached disk. */
export async function saveDocumentSession(state: unknown, options?: { strict?: boolean }): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  // Native writes run off the main thread. Keep the final quit snapshot behind older autosaves.
  const write = pendingDocumentSessionWrite.then(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_document_session", { state });
  });
  pendingDocumentSessionWrite = write.catch(() => undefined);
  await (options?.strict ? write : write.catch(() => undefined));
}

/** Rust sends the committed phase once quit is irreversible. The listener flushes the session
 *  autosave and then calls `confirmQuitAfterFlush`; Rust quits anyway after a short grace period. */
export const QUIT_FLUSH_REQUEST_EVENT = "chemdraft://flush-before-quit";
export type QuitFlushPhase = "committed";
type QuitFlushRequest = { phase: QuitFlushPhase; requestId: number };

export async function listenForQuitFlushRequest(handler: (phase: QuitFlushPhase, requestId: number) => Promise<void>): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenCurrentWindowEvent<QuitFlushRequest | null>(QUIT_FLUSH_REQUEST_EVENT, ({ payload }) => {
    if (payload?.phase === "committed" && Number.isSafeInteger(payload.requestId) && payload.requestId > 0) {
      void handler(payload.phase, payload.requestId).catch(() => undefined);
    }
  });
}

export async function confirmQuitAfterFlush(requestId: number): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("quit_after_flush", { requestId }).catch(() => undefined);
}

export const QUIT_PROMPT_REQUEST_EVENT = "chemdraft://prompt-before-quit";
const EXPORT_PREVIEW_SETTINGS_EVENT = "chemdraft://export-preview-settings";
const QUIT_SETTINGS_EVENT = "chemdraft://quit-settings";
export async function listenForQuitPromptRequest(handler: (requestId: number) => Promise<void>): Promise<Unlisten> {
  if (!isDesktopRuntime()) return () => {};
  return listenCurrentWindowEvent<number>(QUIT_PROMPT_REQUEST_EVENT, (event) => {
    if (Number.isSafeInteger(event.payload) && event.payload > 0) void handler(event.payload).catch(() => {});
  });
}
export async function broadcastQuitSettings(enabled: boolean): Promise<void> {
  dispatchDomToolsetEvent(QUIT_SETTINGS_EVENT, enabled);
  if (isDesktopRuntime()) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(QUIT_SETTINGS_EVENT, enabled);
  }
}
export async function listenForQuitSettings(handler: (enabled: boolean) => void): Promise<Unlisten> {
  const dom = listenForDomToolsetEvent(QUIT_SETTINGS_EVENT, (event) => {
    if (typeof event.detail === "boolean") handler(event.detail);
  });
  if (!isDesktopRuntime()) return dom;
  const native = await listenTauriEvent<boolean>(QUIT_SETTINGS_EVENT, (event) => {
    if (typeof event.payload === "boolean") handler(event.payload);
  });
  return () => { dom(); native(); };
}
export async function broadcastExportPreviewSettings(enabled: boolean): Promise<void> {
  dispatchDomToolsetEvent(EXPORT_PREVIEW_SETTINGS_EVENT, enabled);
  if (isDesktopRuntime()) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(EXPORT_PREVIEW_SETTINGS_EVENT, enabled);
  }
}
export async function listenForExportPreviewSettings(handler: (enabled: boolean) => void, nativeEvents = false): Promise<Unlisten> {
  const dom = listenForDomToolsetEvent(EXPORT_PREVIEW_SETTINGS_EVENT, (event) => {
    if (typeof event.detail === "boolean") handler(event.detail);
  });
  // Same-origin webviews share localStorage on both desktop platforms. Its storage event
  // delivers changes to Export without granting the draft window generic event privileges.
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key === EXPORT_PREVIEW_STORAGE_KEY) handler(loadExportPreviewEnabled());
  };
  window.addEventListener("storage", storage);
  const stop = () => { dom(); window.removeEventListener("storage", storage); };
  if (!nativeEvents || !isDesktopRuntime()) return stop;
  try {
    const native = await listenTauriEvent<boolean>(EXPORT_PREVIEW_SETTINGS_EVENT, (event) => {
      if (typeof event.payload === "boolean") handler(event.payload);
    });
    return () => { stop(); native(); };
  } catch { return stop; }
}
async function quitPromptCommand<T>(command: string, requestId: number): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, { requestId });
}
export async function setQuitPromptEnabled(enabled: boolean): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_quit_prompt_enabled", { enabled });
}
export const prepareQuitPrompt = (id: number): Promise<boolean> => quitPromptCommand("prepare_quit_prompt", id);
export const reportQuitPromptShowing = (id: number): Promise<boolean> => quitPromptCommand("quit_prompt_showing", id);
export type QuitCancelOutcome = "cancelled" | "superseded" | "committed";
export const cancelQuit = (id: number): Promise<QuitCancelOutcome> => quitPromptCommand("cancel_quit", id);
export const resumeQuitAfterPrompt = (id: number): Promise<boolean> => quitPromptCommand("resume_quit_after_prompt", id);
export const confirmPromptedQuit = (id: number): Promise<void> => quitPromptCommand("confirm_prompted_quit", id);
export async function requestQuitAfterClose(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("request_quit_after_close");
}

/** One row of the native Toolbars menu, pushed from the TS toolbar registry. */
export interface ToolbarMenuEntry {
  toolsetId: string;
  title: string;
  visible: boolean;
}

/**
 * Push the Toolbars menu model to Rust so the native menu's toolset rows come from the TS registry
 * rather than Rust's manifest copy. Use for structure (which toolsets exist / their titles); the
 * per-toggle checkmark still flips in place via setMenuChecked.
 */
export async function setToolbarsMenu(
  entries: readonly ToolbarMenuEntry[],
  // Rust rebuilds the whole menu bar here, which recreates the Show Rulers / Show Crosshairs check
  // items; pass their current state so the rebuild preserves the checkmarks instead of forcing them on.
  rulersVisible: boolean,
  crosshairsVisible: boolean,
  hasMultipleDocumentTabs = false
): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_toolbars_menu", { entries, rulersVisible, crosshairsVisible, hasMultipleDocumentTabs }).catch(() => undefined);
}

/**
 * Pushes a native menu item's check state from JS. The main window owns toolset
 * visibility now, so it mirrors each toggle's checkmark here after every change.
 * No-op in the browser build (there is no native menu).
 */
export async function setMenuChecked(commandId: string, checked: boolean): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_menu_checked", { commandId, checked }).catch(() => undefined);
}

interface PaletteCommandOptions {
  preserveInputFocus?: boolean;
  flyoutOpening?: ToolsetFlyoutCommandOpening;
  /** Which of the sending window's own controls a drawing tool was chosen through. Rust credits it
   *  to the sender's toolbar and tells the other toolbar windows before the command lands. */
  toolChoice?: ToolbarToolChoiceClaim;
  /** The document the value was set for (`ToolsetCommandPayload.documentKey`); omit for tools and menus. */
  documentKey?: string;
}

export async function sendPaletteCommand(commandId: string, options?: PaletteCommandOptions): Promise<void> {
  return routeToolsetCommand(commandId, options);
}

/** A preview or cancel names the document it was made for, like a commit, so a late one never reaches another. */
interface PaletteCommandEventOptions {
  /** The document the preview or cancel was made for (`ToolsetCommandPayload.documentKey`). */
  documentKey?: string;
}

export async function sendPaletteCommandPreview(commandId: string, options?: PaletteCommandEventOptions): Promise<void> {
  return emitToolsetCommandEvent(PALETTE_COMMAND_PREVIEW_EVENT, commandId, options?.documentKey);
}

export async function sendPaletteCommandCommit(
  commandId: string, options?: { settleBeforeForward?: true; documentKey?: string }
): Promise<void> {
  const documentKey = options?.documentKey;
  if (options?.settleBeforeForward && isDesktopRuntime()) {
    return routeToolsetCommand(commandId, { commit: true, ...(documentKey !== undefined ? { documentKey } : {}) });
  }
  return emitToolsetCommandEvent(PALETTE_COMMAND_COMMIT_EVENT, commandId, documentKey);
}

export async function sendPaletteCommandCancel(commandId: string, options?: PaletteCommandEventOptions): Promise<void> {
  return emitToolsetCommandEvent(PALETTE_COMMAND_CANCEL_EVENT, commandId, options?.documentKey);
}

// Only shortcut-settle commits share this queue with app commands. Ordinary commits stay
// on the event bus with their previews and cancels.
let paletteCommandQueue: Promise<void> = Promise.resolve();
const pendingPaletteEvents = new Set<Promise<void>>();
// Only bounds a stuck event-plugin emit. Normal ordering is preserved because emit
// resolves after Tauri enqueues the destination eval, before the subsequent invoke.
export const PALETTE_EVENT_SETTLE_TIMEOUT_MS = 500;
export function routeToolsetCommand(
  commandId: string, options?: PaletteCommandOptions & { commit?: boolean }
): Promise<void> {
  // Single delivery: the invoke routes through Rust `route_toolset_command`, which dispatches the
  // native-command DOM event into the main window (the one listener in `listenForToolsetCommands`).
  // E/Z choices use the same guard and reach the document's bond-stereo session listener.
  // No client-side `emit` — that used to also fan out over the tauri event bus, so every command
  // arrived several times and needed `dedupeAdjacentCommands` to collapse it.
  const payload = createToolsetCommandPayload(commandId);
  // The number control also has a previewing slider. Flush all earlier event sends,
  // including its release commit, before entering synchronous IPC. Tauri emit resolves
  // after enqueueing the destination eval; the subsequent route cannot pass that eval.
  const earlierEvents = options?.commit ? [...pendingPaletteEvents] : [];
  const next = paletteCommandQueue.then(async () => {
    if (options?.commit && earlierEvents.length > 0) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled(earlierEvents),
          new Promise<void>((resolve) => { timeout = setTimeout(resolve, PALETTE_EVENT_SETTLE_TIMEOUT_MS); })
        ]);
      } finally {
        clearTimeout(timeout);
      }
    }
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("route_toolset_command", { ...payload, ...options });
  });
  paletteCommandQueue = next;
  // A failed commit also rejects its already-queued command. Fresh gestures may retry.
  void next.catch(() => { if (paletteCommandQueue === next) paletteCommandQueue = Promise.resolve(); });
  return next;
}

function emitToolsetCommandEvent(eventName: string, commandId: string, documentKey?: string): Promise<void> {
  const pending = deliverToolsetCommandEvent(eventName, commandId, documentKey);
  pendingPaletteEvents.add(pending);
  void pending.then(() => pendingPaletteEvents.delete(pending), () => pendingPaletteEvents.delete(pending));
  return pending;
}

async function deliverToolsetCommandEvent(eventName: string, commandId: string, documentKey?: string): Promise<void> {
  const payload = createToolsetCommandPayload(commandId, documentKey);
  dispatchDomToolsetEvent(eventName, payload);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetCommandPayload>(eventName, payload);
}

/** What a detached palette asks the main window to do on its behalf. */
export type PaletteInspectorAction =
  | { kind: "copy"; format: "text" | "markdown" }
  | { kind: "interpretation"; interpretationId: string | undefined };

export async function sendPaletteInspectorAction(action: PaletteInspectorAction): Promise<void> {
  dispatchDomToolsetEvent(PALETTE_INSPECTOR_ACTION_EVENT, action as unknown as ToolsetCommandPayload);
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<PaletteInspectorAction>(PALETTE_INSPECTOR_ACTION_EVENT, action);
}

export async function broadcastToolsetActiveTool(commandId: string): Promise<void> {
  const payload = createToolsetActiveToolPayload(commandId);
  dispatchDomToolsetEvent(TOOLSET_ACTIVE_TOOL_EVENT, payload);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetActiveToolPayload>(TOOLSET_ACTIVE_TOOL_EVENT, payload);
}

export async function requestToolsetActiveTool(): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_ACTIVE_TOOL_REQUEST_EVENT, {});
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_ACTIVE_TOOL_REQUEST_EVENT);
}

export async function broadcastToolsetTextStyle(payload: ToolsetTextStylePayload): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_TEXT_STYLE_EVENT, payload);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetTextStylePayload>(TOOLSET_TEXT_STYLE_EVENT, payload);
}

export async function requestToolsetTextStyle(): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_TEXT_STYLE_REQUEST_EVENT, {});
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_TEXT_STYLE_REQUEST_EVENT);
}

export async function startPaletteWindowDrag(grabX: number, grabY: number): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("start_window_drag", { grabX, grabY });
}

export async function currentWindowLogicalPosition(
  origin: "outer" | "inner" = "outer",
  { includeScale }: { includeScale?: boolean } = {}
): Promise<(ToolsetWindowPosition & { scale?: number; frame?: PopoverFrameInsets }) | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }

  // Native read (window_logical_position): the JS route — outerPosition()/scaleFactor()
  // and dividing — misreported on the FIRST call in a fresh palette webview, which sent
  // the first popover open to a fabricated origin while every later call was fine. Rust
  // asks the window server directly and has no warm-up.
  const { invoke } = await import("@tauri-apps/api/core");
  // Canvas client rectangles start inside the document's native title bar and borders.
  // Undecorated palettes retain their existing outer-origin contract.
  type PositionReply = ToolsetWindowPosition & { scale?: number; frame?: unknown };
  const position = origin === "inner"
    ? await invoke<PositionReply>("window_logical_position", { contentOrigin: true })
    : await invoke<PositionReply>("window_logical_position");
  if (typeof position?.x !== "number" || typeof position?.y !== "number") {
    return undefined;
  }
  const { x, y, scale } = position;
  // With the scale, an outer read also carries the window's visible-frame insets, which are relative
  // to its outer position (`PopoverFrameInsets`), when the native side measures them.
  const frame = includeScale && origin === "outer" ? frameInsets(position.frame) : undefined;
  return {
    x, y,
    ...(includeScale && typeof scale === "number" ? { scale } : {}),
    ...(frame ? { frame } : {})
  };
}

const frameInsets = (value: unknown): PopoverFrameInsets | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const sides = value as Record<string, unknown>;
  const finite = (side: string) => typeof sides[side] === "number" && Number.isFinite(sides[side]);
  return ["left", "top", "right", "bottom"].every(finite)
    ? { left: sides.left as number, top: sides.top as number, right: sides.right as number, bottom: sides.bottom as number }
    : undefined;
};

/** A palette's CSS lengths in native logical lengths: on Linux, with the physical pixels per CSS
 *  pixel its content fit measured (`linuxPixelRatio`, `linuxPalettePixelRatio`) over GTK's window
 *  scale, so popovers and tooltips placed from the palette's coordinates land at its buttons at a
 *  fractional KDE scale; otherwise `cssToNativeLogicalFactor`. */
export function paletteCssToNativeFactor(
  platform: ShortcutPlatform, pageRatio: number, nativeScale?: number, linuxPixelRatio?: number
): number {
  return linuxDrawnContentScale(platform, linuxPixelRatio, nativeScale) ?? cssToNativeLogicalFactor(platform, pageRatio, nativeScale);
}

/** Convert local CSS lengths to native logical lengths on Windows, where WebView2 may also apply Text size. */
export function cssToNativeLogicalFactor(platform: ShortcutPlatform, pageRatio: number, nativeScale?: number): number {
  if (platform === "windows" && Number.isFinite(pageRatio) && pageRatio > 0 &&
      nativeScale !== undefined && Number.isFinite(nativeScale) && nativeScale > 0) {
    return pageRatio / nativeScale;
  }
  return 1;
}

/** Move the calling window to `position` in global logical coordinates (the space
 *  `currentWindowLogicalPosition` and `monitorLogicalBoundsAt` report in). Converted natively with
 *  the scale of the monitor containing the point: `setPosition(new LogicalPosition(...))` converts
 *  with the moving window's own scale, which on mixed-DPI setups put popovers and tooltips on the
 *  wrong monitor. A popover passes its `toolsetId`: its position was measured in its owner window,
 *  whose scale picks the monitor where mixed-DPI monitors' logical bounds overlap, as in its
 *  work-area query (`popoverWorkAreaAt`). The native side honors it only from that toolset's own
 *  popover window. */
export async function setCurrentWindowLogicalPosition(
  position: ToolsetWindowPosition,
  toolsetId?: string
): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  const { x, y } = position;
  await invoke("set_current_window_global_position", toolsetId === undefined ? { x, y } : { x, y, toolsetId });
}

export async function setCurrentWindowLogicalSize(size: ToolsetWindowSize): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const { getCurrentWindow, LogicalSize } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setSize(new LogicalSize(size.width, size.height));
}

/** Fit a Windows webview in device pixels using the ratio that applied to its CSS measurement. */
export async function setCurrentContentWindowSize(size: ToolsetWindowSize, pageRatio: number): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { width, height } = contentPhysicalSize(size, pageRatio);
  const { getCurrentWindow, PhysicalSize } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setSize(new PhysicalSize(width, height));
}

type CurrentWindowLogicalWorkArea = MonitorLogicalBounds & { physicalHeight?: number };

/** Use the destination monitor's work area and scale, including taskbar/Dock exclusions.
 * Never use this webview's height: content-fit windows would shrink their own cap on every resize. */
export async function currentWindowLogicalWorkArea(): Promise<CurrentWindowLogicalWorkArea> {
  if (isDesktopRuntime()) {
    // Native command, not `currentMonitor()`: the plugin builds monitors off the main thread, which
    // crashes GTK/X11 builds (see monitor_query.rs).
    const { invoke } = await import("@tauri-apps/api/core");
    const area = await invoke<CurrentWindowLogicalWorkArea | null>("current_window_logical_work_area").catch(() => null);
    if (area) {
      return area;
    }
  }
  const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
  const left = screen.availLeft ?? 0;
  const top = screen.availTop ?? 0;
  return { left, top, right: left + (screen.availWidth || 1024), bottom: top + (screen.availHeight || 768) };
}

/** Re-evaluate the cap after moving to another display or changing display scale/resolution. */
export async function listenForCurrentWindowWorkAreaChanges(
  handler: () => void, includeNativeResize = false
): Promise<Unlisten> {
  window.addEventListener("resize", handler);
  const listeners = await Promise.allSettled([
    listenCurrentWindowEvent("tauri://move", handler),
    listenCurrentWindowEvent("tauri://scale-change", handler),
    ...(includeNativeResize ? [listenCurrentWindowEvent("tauri://resize", handler)] : [])
  ]);
  return () => {
    window.removeEventListener("resize", handler);
    for (const listener of listeners) {
      if (listener.status === "fulfilled") listener.value();
    }
  };
}

/** The document window's native resizes, which include its restore from the taskbar (Windows sends
 * Resized then; lib.rs relies on the same event to restore suspended utilities). A palette hidden
 * with its minimized owner gets no move or resize of its own when it reappears. */
export async function listenForDocumentWindowResize(handler: () => void): Promise<Unlisten> {
  // The document window's label (DOCUMENT_WINDOW_LABEL in windowCommands.ts).
  return listenWindowEvent("main", "tauri://resize", handler);
}

/** Ask native placement to constrain the inspector's current frame on its destination monitor. */
export async function clampCurrentInspectorFrame(): Promise<void> {
  if (!isDesktopRuntime()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("clamp_current_inspector_frame");
}

/** Request a fit and get the physical client size to verify, or null if the window is minimized.
 * Windows: `rescaled` marks a fit that follows a page-ratio change (a live Text size change).
 * Native placement then moves a toolbar that grew past its work area back inside, unless it already
 * ran past before it grew (resize_toolset_window). A display-scale change is not covered: Windows
 * has already resized the window for its new DPI, so native judges the grown size as the old one. */
export async function fitCurrentPaletteWindow(
  size: ToolsetWindowSize, area: MonitorLogicalBounds, windowsSizing?: { pixelRatio: number; rescaled?: boolean },
  linuxPixelRatio?: number
): Promise<ToolsetWindowSize | null> {
  if (!isDesktopRuntime()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ToolsetWindowSize | null>("resize_toolset_window", paletteFitPayload(size, area, windowsSizing, linuxPixelRatio));
}

/** Read the live native client size in physical pixels. */
export async function currentPaletteWindowSize(): Promise<ToolsetWindowSize> {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().innerSize();
}

/** The calling window's native scale factor (on Linux GTK's whole-number scale, which tao reports),
 *  or undefined when it cannot be read. */
export async function currentWindowScaleFactor(): Promise<number | undefined> {
  if (!isDesktopRuntime()) return undefined;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const scale: unknown = await getCurrentWindow().scaleFactor();
    return typeof scale === "number" && Number.isFinite(scale) && scale > 0 ? scale : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reveal the calling palette popover above the palette it belongs to. Rust shows it and then raises
 * it among the document's owned windows: the JS window `show()` alone left it underneath its palette
 * on Windows whenever the two overlapped. Falls back to that plain `show()` if the command is
 * unavailable for focusable pickers. Flyouts register their identity with the native show command.
 * Returns whether the native window became visible.
 */
export async function showCurrentToolsetPopoverWindow(
  focusMode: ToolsetPopoverFocusMode = "focus", kind?: ToolsetPopoverContent["kind"], flyoutOpening?: ToolsetFlyoutCommandOpening
): Promise<boolean> {
  if (!isDesktopRuntime()) {
    return false;
  }

  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<boolean>("show_toolset_popover_window", {
      focusMode, ...(kind ? { kind } : {}), ...(flyoutOpening ? { flyoutOpening } : {})
    });
  } catch (error) {
    if (focusMode === "preserve" || flyoutOpening) throw error;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const window = getCurrentWindow();
    await window.show();
    return window.isVisible();
  }
}

export async function focusCurrentWindowAndWebview(
  options: { onlyIfAppActive?: boolean } = {}
): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }

  const [{ invoke }, { getCurrentWindow }, { getCurrentWebview }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/window"),
    import("@tauri-apps/api/webview")
  ]);

  if (options.onlyIfAppActive) {
    const raised = await invoke<boolean>("focus_main_document_window_if_app_active").catch(() => false);
    // JS setFocus also raises native windows; it must not bypass a refused native activation.
    if (raised !== true) {
      return;
    }
  } else {
    await invoke("focus_main_document_window").catch(() => undefined);
  }
  await Promise.allSettled([
    getCurrentWindow().setFocus(),
    getCurrentWebview().setFocus()
  ]);
}

/** Receives a command and, for a palette value, the document it was set for (`ToolsetCommandPayload.documentKey`). */
type ToolsetCommandHandler = (commandId: string, documentKey?: string) => void;

export async function listenForPaletteCommands(handler: ToolsetCommandHandler): Promise<Unlisten> {
  return listenForToolsetCommands(handler);
}

export async function listenForToolsetCommands(handler: ToolsetCommandHandler): Promise<Unlisten> {
  // Native palette clicks arrive as the `native-command` DOM event that Rust `route_toolset_command`
  // dispatches into the main window (see `routeToolsetCommand`). That is now the single delivery path,
  // so a plain DOM listener receives each command exactly once — no tauri-bus fan-out, no dedupe.
  return listenForDomToolsetCommands(handler);
}

export async function listenForPaletteCommandPreviews(handler: ToolsetCommandHandler): Promise<Unlisten> {
  return listenForToolsetCommandPayload(PALETTE_COMMAND_PREVIEW_EVENT, handler);
}

export async function listenForPaletteCommandCommits(handler: ToolsetCommandHandler): Promise<Unlisten> {
  return listenForToolsetCommandPayload(PALETTE_COMMAND_COMMIT_EVENT, handler);
}

export async function listenForPaletteCommandCancels(handler: ToolsetCommandHandler): Promise<Unlisten> {
  return listenForToolsetCommandPayload(PALETTE_COMMAND_CANCEL_EVENT, handler);
}

export async function listenForPaletteInspectorActions(
  handler: (action: PaletteInspectorAction) => void
): Promise<Unlisten> {
  const onDom = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (isPaletteInspectorAction(detail)) handler(detail);
  };
  globalThis.addEventListener?.(PALETTE_INSPECTOR_ACTION_EVENT, onDom as EventListener);
  const unlistenDom = (): void => {
    globalThis.removeEventListener?.(PALETTE_INSPECTOR_ACTION_EVENT, onDom as EventListener);
  };
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<unknown>(PALETTE_INSPECTOR_ACTION_EVENT, (event) => {
    // Validated rather than cast: this arrives over the event bus from another webview, and
    // dereferencing a field on a malformed payload throws inside the listener.
    if (isPaletteInspectorAction(event.payload)) handler(event.payload);
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

function isPaletteInspectorAction(payload: unknown): payload is PaletteInspectorAction {
  if (typeof payload !== "object" || payload === null) return false;
  const candidate = payload as { kind?: unknown; format?: unknown; interpretationId?: unknown };
  if (candidate.kind === "copy") return candidate.format === "text" || candidate.format === "markdown";
  if (candidate.kind === "interpretation") {
    return candidate.interpretationId === undefined || typeof candidate.interpretationId === "string";
  }
  return false;
}

export async function listenForToolsetActiveTool(handler: (commandId: string) => void): Promise<Unlisten> {
  return listenForToolsetCommandPayload(TOOLSET_ACTIVE_TOOL_EVENT, handler);
}

/** Window-local pointer position pushed by Rust's palette pointer feed (desktop only). The palette
 *  panels never become the key window, so the OS never delivers hover to their webviews; Rust polls
 *  the cursor and feeds it here, and PaletteWindow synthesizes pointerover/out (tooltips, hover).
 *  Every webview's `listen()` sees every event regardless of the emit target, so payloads carry the
 *  toolset id and each palette filters to its own. */
export async function listenForPalettePointer(
  toolsetId: string,
  handler: (payload: { x: number; y: number }) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<{ toolsetId?: string; x?: number; y?: number }>(PALETTE_POINTER_EVENT, (event) => {
    if (event.payload?.toolsetId !== toolsetId) {
      return;
    }
    if (typeof event.payload.x === "number" && typeof event.payload.y === "number") {
      handler({ x: event.payload.x, y: event.payload.y });
    }
  });
}

/** The cursor left this palette window (or something covered it) — clear synthesized hover. */
export async function listenForPalettePointerLeave(
  toolsetId: string,
  handler: () => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<{ toolsetId?: string }>(PALETTE_POINTER_LEAVE_EVENT, (event) => {
    if (event.payload?.toolsetId === toolsetId) {
      handler();
    }
  });
}

/** Push the current toolbar layout state to every native palette webview. Each palette builds its
 *  toolbar from the layout state ONCE at window creation, so without this broadcast the Customize
 *  dialog's item hides/reorders/renames never reach an already-open palette. Desktop only — the
 *  browser renders palettes in-window straight from MainWindow state. */
export async function broadcastToolsetLayoutState(layoutState: unknown): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_LAYOUT_STATE_EVENT, layoutState);
}

export async function listenForToolsetLayoutState(
  handler: (layoutState: unknown) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent(TOOLSET_LAYOUT_STATE_EVENT, (event) => handler(event.payload));
}

/** A freshly created palette window asks the main window for the current layout state — the disk
 *  copy it loads on mount can be stale while the save chain is still flushing (create-vs-save race,
 *  same shape as the popover content request). */
export async function requestToolsetLayoutState(): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_LAYOUT_STATE_REQUEST_EVENT);
}

export async function listenForToolsetLayoutStateRequests(handler: () => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent(TOOLSET_LAYOUT_STATE_REQUEST_EVENT, () => handler());
}

// The effective command catalog is runtime state: undo/redo availability changes with history, and
// user/plugin/renamed toolsets change the generated launcher commands. Persisted toolbar layouts
// intentionally store command ids only; this channel lets detached native palettes resolve those
// ids against the main window's current CommandSpec objects instead of freezing metadata in state.
function isToolsetCommandSpecsPayload(value: unknown): value is ToolsetCommandSpecsPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as ToolsetCommandSpecsPayload).commands) &&
    (value as ToolsetCommandSpecsPayload).commands.every((command) =>
      typeof command === "object" &&
      command !== null &&
      typeof command.id === "string" &&
      typeof command.title === "string" &&
      typeof command.icon === "string" &&
      (command.source === undefined || typeof command.source === "string")
    )
  );
}

/** Main → palettes: publish the current command metadata and enabled state. */
export async function broadcastToolsetCommandSpecs(commands: readonly CommandSpec[]): Promise<void> {
  const payload: ToolsetCommandSpecsPayload = { commands: [...commands] };
  if (!isDesktopRuntime()) {
    dispatchDomToolsetEvent(TOOLSET_COMMAND_SPECS_EVENT, payload);
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetCommandSpecsPayload>(TOOLSET_COMMAND_SPECS_EVENT, payload);
}

export async function listenForToolsetCommandSpecs(
  handler: (commands: CommandSpec[]) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return listenForDomToolsetEvent(TOOLSET_COMMAND_SPECS_EVENT, (event) => {
      if (isToolsetCommandSpecsPayload(event.detail)) {
        handler(event.detail.commands);
      }
    });
  }
  return listenTauriEvent<ToolsetCommandSpecsPayload>(TOOLSET_COMMAND_SPECS_EVENT, (event) => {
    if (isToolsetCommandSpecsPayload(event.payload)) {
      handler(event.payload.commands);
    }
  });
}

/** A detached palette asks the main window for a fresh command snapshot after subscribing. */
export async function requestToolsetCommandSpecs(): Promise<void> {
  if (!isDesktopRuntime()) {
    dispatchDomToolsetEvent(TOOLSET_COMMAND_SPECS_REQUEST_EVENT, {});
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_COMMAND_SPECS_REQUEST_EVENT);
}

export async function listenForToolsetCommandSpecsRequests(handler: () => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return listenForDomToolsetEvent(TOOLSET_COMMAND_SPECS_REQUEST_EVENT, () => handler());
  }
  return listenTauriEvent(TOOLSET_COMMAND_SPECS_REQUEST_EVENT, () => handler());
}

// A native palette webview only ships with the CORE toolset manifest. Plugin toolsets are contributed
// at runtime in the main window, so their DEFINITIONS (not just command metadata) must be published to
// the palette webviews — otherwise a window opened for a plugin toolset can't find it and renders the
// wrong toolbar. Mirrors the command-specs channel: broadcast on change, and answer a late palette's
// request. Browser/tests use the DOM bus; desktop uses the Tauri event bus.
function isToolsetDefinitionsPayload(value: unknown): value is ToolsetDefinitionsPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as ToolsetDefinitionsPayload).toolsets) &&
    (value as ToolsetDefinitionsPayload).toolsets.every((toolset) =>
      typeof toolset === "object" &&
      toolset !== null &&
      typeof (toolset as ToolsetDefinition).id === "string" &&
      typeof (toolset as ToolsetDefinition).title === "string" &&
      Array.isArray((toolset as ToolsetDefinition).groups)
    )
  );
}

/** Main → palettes: publish the current plugin toolset definitions. */
export async function broadcastToolsetDefinitions(toolsets: readonly ToolsetDefinition[]): Promise<void> {
  const payload: ToolsetDefinitionsPayload = { toolsets: [...toolsets] };
  if (!isDesktopRuntime()) {
    dispatchDomToolsetEvent(TOOLSET_DEFINITIONS_EVENT, payload);
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetDefinitionsPayload>(TOOLSET_DEFINITIONS_EVENT, payload);
}

export async function listenForToolsetDefinitions(
  handler: (toolsets: ToolsetDefinition[]) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return listenForDomToolsetEvent(TOOLSET_DEFINITIONS_EVENT, (event) => {
      if (isToolsetDefinitionsPayload(event.detail)) {
        handler(event.detail.toolsets);
      }
    });
  }
  return listenTauriEvent<ToolsetDefinitionsPayload>(TOOLSET_DEFINITIONS_EVENT, (event) => {
    if (isToolsetDefinitionsPayload(event.payload)) {
      handler(event.payload.toolsets);
    }
  });
}

/** A detached palette asks the main window for the current plugin toolset definitions after subscribing. */
export async function requestToolsetDefinitions(): Promise<void> {
  if (!isDesktopRuntime()) {
    dispatchDomToolsetEvent(TOOLSET_DEFINITIONS_REQUEST_EVENT, {});
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_DEFINITIONS_REQUEST_EVENT);
}

export async function listenForToolsetDefinitionsRequests(handler: () => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return listenForDomToolsetEvent(TOOLSET_DEFINITIONS_REQUEST_EVENT, () => handler());
  }
  return listenTauriEvent(TOOLSET_DEFINITIONS_REQUEST_EVENT, () => handler());
}

// ————————————————————————————————————————————————————————————————————————————————————————————————
// In-place customize mode (core.main): the palette sends single edit ops back to the main window,
// which applies them against its authoritative layout state and re-broadcasts. Ops (not full state)
// so a stale palette snapshot can't clobber. Browser builds use a DOM CustomEvent; desktop builds
// use the Tauri event bus. The channels are mutually exclusive: when the desktop falls back to an
// in-window palette, dual dispatch would make the main window receive its own edit twice.
// ————————————————————————————————————————————————————————————————————————————————————————————————

/** One in-place customize edit. Applied in MainWindow via `applyToolsetLayoutEdit`; `exitCustomize`
 *  is handled by the caller (mode state), not the layout applier. */
export type ToolsetLayoutEdit =
  | { kind: "reorderItems"; groupId: string; orderedItemIds: string[] }
  | { kind: "addCommand"; groupId: string; index: number; commandId: string }
  | { kind: "addSpacer"; groupId: string; index: number }
  | { kind: "addSeparator"; groupId: string; index: number }
  | { kind: "addWidget"; groupId: string; index: number; widgetId: string }
  | { kind: "removeItem"; itemId: string }
  | { kind: "resetToolset" }
  | { kind: "exitCustomize" };

export interface ToolsetLayoutEditPayload {
  toolsetId: string;
  edit: ToolsetLayoutEdit;
}

export interface ToolsetCustomizeModePayload {
  toolsetId: string;
  active: boolean;
}

function isToolsetLayoutEditPayload(value: unknown): value is ToolsetLayoutEditPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ToolsetLayoutEditPayload).toolsetId === "string" &&
    typeof (value as ToolsetLayoutEditPayload).edit === "object" &&
    (value as ToolsetLayoutEditPayload).edit !== null &&
    typeof (value as { edit: { kind?: unknown } }).edit.kind === "string"
  );
}

function isToolsetCustomizeModePayload(value: unknown): value is ToolsetCustomizeModePayload {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ToolsetCustomizeModePayload).toolsetId === "string" &&
    typeof (value as ToolsetCustomizeModePayload).active === "boolean"
  );
}

/** Palette → main: apply one customize edit. */
export async function sendToolsetLayoutEdit(payload: ToolsetLayoutEditPayload): Promise<void> {
  if (!isDesktopRuntime()) {
    dispatchDomToolsetEvent(TOOLSET_LAYOUT_EDIT_EVENT, payload);
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetLayoutEditPayload>(TOOLSET_LAYOUT_EDIT_EVENT, payload);
}

export async function listenForToolsetLayoutEdits(
  handler: (payload: ToolsetLayoutEditPayload) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return listenForDomToolsetEvent(TOOLSET_LAYOUT_EDIT_EVENT, (event) => {
      if (isToolsetLayoutEditPayload(event.detail)) {
        handler(event.detail);
      }
    });
  }
  return listenTauriEvent<ToolsetLayoutEditPayload>(TOOLSET_LAYOUT_EDIT_EVENT, (event) => {
    if (isToolsetLayoutEditPayload(event.payload)) {
      handler(event.payload);
    }
  });
}

/** Main → palettes: customize mode turned on/off for a toolset. */
export async function broadcastToolsetCustomizeMode(payload: ToolsetCustomizeModePayload): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_CUSTOMIZE_MODE_EVENT, payload);
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit<ToolsetCustomizeModePayload>(TOOLSET_CUSTOMIZE_MODE_EVENT, payload);
}

export async function listenForToolsetCustomizeMode(
  handler: (payload: ToolsetCustomizeModePayload) => void
): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(TOOLSET_CUSTOMIZE_MODE_EVENT, (event) => {
    if (isToolsetCustomizeModePayload(event.detail)) {
      handler(event.detail);
    }
  });
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<ToolsetCustomizeModePayload>(TOOLSET_CUSTOMIZE_MODE_EVENT, (event) => {
    if (isToolsetCustomizeModePayload(event.payload)) {
      handler(event.payload);
    }
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

/** A palette that mounts mid-mode asks the main window for the current customize-mode state. */
export async function requestToolsetCustomizeMode(): Promise<void> {
  dispatchDomToolsetEvent(TOOLSET_CUSTOMIZE_MODE_REQUEST_EVENT, {});
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(TOOLSET_CUSTOMIZE_MODE_REQUEST_EVENT);
}

export async function listenForToolsetCustomizeModeRequests(handler: () => void): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(TOOLSET_CUSTOMIZE_MODE_REQUEST_EVENT, () => handler());
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent(TOOLSET_CUSTOMIZE_MODE_REQUEST_EVENT, () => handler());
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

/** Content + anchor for the ONE shared floating tooltip window. Coordinates are global logical px
 *  (top-left origin): the tooltip centers itself on `anchorCenterX` below the button (`belowY`),
 *  flipping above (`aboveY` = the would-be bottom edge) when there's no room underneath. A palette
 *  webview can't paint outside its content-fit window, so the tooltip gets its own window — the
 *  same reason popovers/flyouts do. */
export interface PaletteTooltipPayload {
  title: string;
  description?: string;
  shortcut?: string;
  anchorCenterX: number;
  belowY: number;
  aboveY: number;
  /** Linux at a fractional KDE scale: native logical pixels per CSS pixel the tooltip's page is drawn
   *  at (`linuxDrawnContentScale`); the tooltip sizes its window with it. Missing: CSS px = logical px. */
  linuxContentScale?: number;
  /** The palette that asked. Rust refuses a reveal whose palette has since closed or hidden, and
   *  closing a palette hides only its own tooltip (show_toolset_tooltip_window). */
  sourceToolsetId?: string;
}

export async function showPaletteFloatingTooltip(payload: PaletteTooltipPayload): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(PALETTE_TOOLTIP_SHOW_EVENT, payload);
}

/** Global-logical bounds of one attached monitor. Mirrors the Rust side's
 *  monitor_logical_bounds: physical position/size divided by that monitor's own
 *  scale factor, in the shared global logical coordinate space. */
export interface MonitorLogicalBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The logical bounds of the attached monitor containing the given global-logical
 *  point, or undefined when no monitor contains it (or outside the desktop runtime).
 *  Used to clamp floating chrome (the palette tooltip window) to the monitor its
 *  anchor lives on — clamping against `window.screen` pins it to whichever display
 *  the floating window happened to be on, which is wrong on multi-display setups. */
export async function monitorLogicalBoundsAt(
  x: number,
  y: number
): Promise<MonitorLogicalBounds | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }
  const area = await monitorLogicalAreaAt(x, y);
  return area && logicalBounds(area);
}

/** The work area (Dock, menu bar and taskbar excluded) of the attached monitor containing the
 *  given global-logical point, or undefined when no monitor contains it (or outside the desktop
 *  runtime). The monitor is found by its whole bounds, so a point over the Dock still has one.
 *  `toolsetId` names the palette the point was measured in (the tooltip's source palette), whose
 *  scale picks the monitor where mixed-DPI monitors' logical bounds overlap, as in
 *  `monitorPlacementAreaAt`. */
export async function monitorLogicalWorkAreaAt(
  x: number,
  y: number,
  toolsetId?: string
): Promise<MonitorLogicalBounds | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }
  return (await monitorPlacementAreaAt(x, y, toolsetId))?.workArea;
}

/** The work area of the monitor under a global logical point, as `monitorLogicalWorkAreaAt`, with
 *  that monitor's own scale and the CALLING window's visible-frame insets (`PopoverFrameInsets`)
 *  when the native side reports them. Popovers place themselves with it (`placePopoverWindow`): a
 *  Windows window spans its device pixels over the scale of its monitor, and its position is its
 *  outer rectangle, invisible resize border included. A popover passes its `toolsetId`
 *  (`popoverWorkAreaAt`); every other caller leaves it out. */
export async function monitorPlacementAreaAt(
  x: number,
  y: number,
  toolsetId?: string
): Promise<{ workArea: MonitorLogicalBounds; scale?: number; frame?: PopoverFrameInsets } | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }
  const area = await monitorLogicalAreaAt(x, y, toolsetId);
  if (!area) return undefined;
  // An older native side reports only the whole monitor; that is still better than nothing.
  const workArea = isLogicalBounds(area.workArea) ? logicalBounds(area.workArea) : logicalBounds(area);
  const { scale } = area;
  const frame = frameInsets(area.windowFrame);
  return {
    workArea,
    ...(typeof scale === "number" && Number.isFinite(scale) && scale > 0 ? { scale } : {}),
    ...(frame ? { frame } : {})
  };
}

/** The work area of the monitor under a point given in the calling window's own logical space
 *  (`currentWindowLogicalPosition` plus client coordinates), reported in that same space, and how
 *  many units of it one logical pixel on that monitor spans. Unlike the global logical space, this
 *  one stays one-to-one with the desktop on Windows when the monitors' scales differ. Undefined
 *  when no monitor contains the point (or outside the desktop runtime). */
export async function monitorWorkAreaInWindowSpaceAt(
  x: number,
  y: number
): Promise<{ workArea: MonitorLogicalBounds; unitsPerLogicalPixel: number } | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const area = await invoke<MonitorLogicalArea | null>("monitor_logical_bounds_at", { x, y, windowSpace: true })
    .catch(() => null);
  if (!isLogicalBounds(area)) return undefined;
  const units = area.unitsPerLogicalPixel;
  return {
    workArea: isLogicalBounds(area.workArea) ? logicalBounds(area.workArea) : logicalBounds(area),
    unitsPerLogicalPixel: typeof units === "number" && Number.isFinite(units) && units > 0 ? units : 1
  };
}

/** The work area (taskbar, Dock and menu bar excluded) and scale of the monitor under the
 *  global-logical point, for placing a popover that must stay fully visible, flat, with the
 *  calling window's visible-frame insets (`frame`) when the native side reports them. `toolsetId`
 *  is the popover's: the point was measured in the window that owns it (its palette, or the
 *  document window), whose scale picks the right monitor where mixed-DPI monitors' logical bounds
 *  overlap (monitor_query.rs). The work area is chosen as `monitorPlacementAreaAt` chooses it (the
 *  whole monitor when the native side reports no work area). Falls back to the calling window's
 *  own work area, with its page ratio as an `estimatedScale` only, when no monitor contains the
 *  point, and is undefined when that fails too (or outside the desktop runtime). */
export async function popoverWorkAreaAt(
  x: number,
  y: number,
  toolsetId?: string
): Promise<PopoverWorkArea | undefined> {
  if (!isDesktopRuntime()) {
    return undefined;
  }
  const area = await monitorPlacementAreaAt(x, y, toolsetId);
  if (area) {
    const { workArea, scale, frame } = area;
    return { ...workArea, ...(scale !== undefined ? { scale } : {}), ...(frame ? { frame } : {}) };
  }
  // The calling window's own work area. Its page ratio only estimates the monitor's scale (Windows
  // Text size enlarges it), so it is never reported as the measured `scale`, and there is no frame.
  const { invoke } = await import("@tauri-apps/api/core");
  const own = await invoke<MonitorLogicalBounds | null>("current_window_logical_work_area").catch(() => null);
  return isLogicalBounds(own) ? { ...logicalBounds(own), estimatedScale: window.devicePixelRatio || 1 } : undefined;
}

/** What `monitor_logical_bounds_at` returns: the whole monitor, plus its work area. */
type MonitorLogicalArea = MonitorLogicalBounds & {
  workArea?: MonitorLogicalBounds; unitsPerLogicalPixel?: number; scale?: number; windowFrame?: unknown;
};

const logicalBounds = ({ left, top, right, bottom }: MonitorLogicalBounds): MonitorLogicalBounds =>
  ({ left, top, right, bottom });

const isLogicalBounds = (value: unknown): value is MonitorLogicalBounds =>
  typeof value === "object" && value !== null &&
  (["left", "top", "right", "bottom"] as const).every(key => typeof (value as Record<string, unknown>)[key] === "number");

async function monitorLogicalAreaAt(x: number, y: number, toolsetId?: string): Promise<MonitorLogicalArea | undefined> {
  // Native command, not `availableMonitors()`: see currentWindowLogicalWorkArea. A popover's
  // `toolsetId` lets the native side pick the monitor by its owner window's scale.
  const { invoke } = await import("@tauri-apps/api/core");
  const area = await invoke<MonitorLogicalArea | null>(
    "monitor_logical_bounds_at", toolsetId === undefined ? { x, y } : { x, y, toolsetId }
  ).catch(() => null);
  return isLogicalBounds(area) ? area : undefined;
}

export async function hidePaletteFloatingTooltip(): Promise<void> {
  if (!isDesktopRuntime()) {
    return;
  }
  const { emit } = await import("@tauri-apps/api/event");
  await emit(PALETTE_TOOLTIP_HIDE_EVENT);
}

export async function listenForPaletteTooltipShow(
  handler: (payload: PaletteTooltipPayload) => void
): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<PaletteTooltipPayload>(PALETTE_TOOLTIP_SHOW_EVENT, (event) => {
    if (typeof event.payload?.title === "string" && typeof event.payload.anchorCenterX === "number") {
      handler(event.payload);
    }
  });
}

export async function listenForPaletteTooltipHide(handler: () => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent(PALETTE_TOOLTIP_HIDE_EVENT, () => handler());
}

export async function listenForToolsetActiveToolRequests(handler: () => void): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(TOOLSET_ACTIVE_TOOL_REQUEST_EVENT, () => handler());
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent(TOOLSET_ACTIVE_TOOL_REQUEST_EVENT, () => handler());
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

export async function listenForToolsetTextStyle(handler: (payload: ToolsetTextStylePayload) => void): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(TOOLSET_TEXT_STYLE_EVENT, (event) => {
    const payload = event.detail;
    if (isToolsetTextStylePayload(payload)) {
      handler(payload);
    }
  });
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<ToolsetTextStylePayload>(TOOLSET_TEXT_STYLE_EVENT, (event) => {
    if (isToolsetTextStylePayload(event.payload)) {
      handler(event.payload);
    }
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

export async function listenForToolsetTextStyleRequests(handler: () => void): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetEvent(TOOLSET_TEXT_STYLE_REQUEST_EVENT, () => handler());
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent(TOOLSET_TEXT_STYLE_REQUEST_EVENT, () => handler());
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

function listenForDomToolsetCommands(handler: ToolsetCommandHandler): Unlisten {
  return listenForDomToolsetCommandPayload(DOM_COMMAND_EVENT, handler);
}

function dispatchDomToolsetEvent(eventName: string, payload: unknown): void {
  window.dispatchEvent(new CustomEvent(eventName, { detail: payload }));
}

function listenForDomToolsetEvent(eventName: string, handler: (event: CustomEvent<unknown>) => void): Unlisten {
  const listener = (event: Event) => {
    handler(event as CustomEvent<unknown>);
  };
  window.addEventListener(eventName, listener);
  return () => window.removeEventListener(eventName, listener);
}

function listenForDomToolsetCommandPayload(eventName: string, handler: ToolsetCommandHandler): Unlisten {
  return listenForDomToolsetEvent(eventName, (event) => deliverToolsetCommandPayload(event.detail, handler));
}

function deliverToolsetCommandPayload(detail: unknown, handler: ToolsetCommandHandler): void {
  const payload = detail as Partial<ToolsetCommandPayload> | undefined;
  if (typeof payload?.commandId !== "string") return;
  if (typeof payload.documentKey === "string") handler(payload.commandId, payload.documentKey);
  else handler(payload.commandId);
}

async function listenForToolsetCommandPayload(eventName: string, handler: ToolsetCommandHandler): Promise<Unlisten> {
  const unlistenDom = listenForDomToolsetCommandPayload(eventName, handler);
  if (!isDesktopRuntime()) {
    return unlistenDom;
  }
  const unlistenTauri = await listenTauriEvent<ToolsetCommandPayload>(eventName, (event) => {
    deliverToolsetCommandPayload(event.payload, handler);
  });
  return () => {
    unlistenDom();
    unlistenTauri();
  };
}

function isToolsetTextStylePayload(payload: unknown): payload is ToolsetTextStylePayload {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }

  const candidate = payload as Partial<ToolsetTextStylePayload>;
  return (
    typeof candidate.currentTextStyle === "object" &&
    candidate.currentTextStyle !== null &&
    (
      candidate.currentTextScript === "normal" ||
      candidate.currentTextScript === "subscript" ||
      candidate.currentTextScript === "superscript"
    )
  );
}

export async function listenForToolsetWindowStates(handler: (state: ToolsetWindowState) => void): Promise<Unlisten> {
  if (!isDesktopRuntime()) {
    return () => undefined;
  }
  return listenTauriEvent<ToolsetWindowState>(TOOLSET_WINDOW_STATE_EVENT, (event) => {
    if (typeof event.payload?.toolsetId === "string" && typeof event.payload?.open === "boolean") {
      handler(event.payload);
    }
  });
}

async function invokeToolsetWindow(commandName: string, toolsetId: string): Promise<ToolsetWindowState> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ToolsetWindowState>(commandName, { toolsetId });
}

export const COMPOUND_LAYOUT_SETTINGS_EVENT = "chemdraft://compound-layout-settings";

export const DRAWING_SETTINGS_EVENT = "chemdraft://drawing-settings";

export async function broadcastDrawingSettings(settings: DrawingSettings): Promise<void> {
  dispatchDomToolsetEvent(DRAWING_SETTINGS_EVENT, settings);
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit<DrawingSettings>(DRAWING_SETTINGS_EVENT, settings);
}

export async function listenForDrawingSettings(handler: (settings: DrawingSettings) => void): Promise<Unlisten> {
  const onStorage = (event: StorageEvent) => {
    if (event.key === DRAWING_SETTINGS_STORAGE_KEY || event.key === null) handler(loadDrawingSettings());
  };
  globalThis.addEventListener?.("storage", onStorage);
  const removeStorage = () => globalThis.removeEventListener?.("storage", onStorage);
  const unlistenDom = listenForDomToolsetEvent(DRAWING_SETTINGS_EVENT, event => {
    if (isDrawingSettings(event.detail)) handler(event.detail);
  });
  if (!isDesktopRuntime()) return () => { unlistenDom(); removeStorage(); };
  const unlistenTauri = await listenTauriEvent<DrawingSettings>(DRAWING_SETTINGS_EVENT, event => {
    if (isDrawingSettings(event.payload)) handler(event.payload);
  });
  return () => { removeStorage(); unlistenDom(); unlistenTauri(); };
}

export const ELECTRON_MARK_EDITING_SETTINGS_EVENT = "chemdraft://electron-mark-editing-settings";

export async function broadcastElectronMarkEditingSettings(enabled: boolean): Promise<void> {
  dispatchDomToolsetEvent(ELECTRON_MARK_EDITING_SETTINGS_EVENT, enabled);
  if (!isDesktopRuntime()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(ELECTRON_MARK_EDITING_SETTINGS_EVENT, enabled);
}

export async function listenForElectronMarkEditingSettings(handler: (enabled: boolean) => void): Promise<Unlisten> {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ELECTRON_MARK_EDITING_STORAGE_KEY || event.key === null) handler(loadDirectElectronMarkEditing());
  };
  globalThis.addEventListener?.("storage", onStorage);
  const unlistenDom = listenForDomToolsetEvent(ELECTRON_MARK_EDITING_SETTINGS_EVENT, event => {
    if (typeof event.detail === "boolean") handler(event.detail);
  });
  const unlistenTauri = isDesktopRuntime() ? await listenTauriEvent<boolean>(ELECTRON_MARK_EDITING_SETTINGS_EVENT, event => {
    if (typeof event.payload === "boolean") handler(event.payload);
  }) : undefined;
  return () => {
    globalThis.removeEventListener?.("storage", onStorage);
    unlistenDom();
    unlistenTauri?.();
  };
}

export async function broadcastCompoundLayoutSettings(settings: CompoundLayoutSettings): Promise<void> {
  dispatchDomToolsetEvent(COMPOUND_LAYOUT_SETTINGS_EVENT, settings);
  if (!isDesktopRuntime()) {
    return;
  }

  const { emit } = await import("@tauri-apps/api/event");
  await emit<CompoundLayoutSettings>(COMPOUND_LAYOUT_SETTINGS_EVENT, settings);
}

export async function listenForCompoundLayoutSettings(
  handler: (settings: CompoundLayoutSettings) => void
): Promise<Unlisten> {
  const onStorage = (event: StorageEvent) => { if (event.key === COMPOUND_LAYOUT_STORAGE_KEY || event.key === null) handler(loadCompoundLayoutSettings()); };
  globalThis.addEventListener?.("storage", onStorage);
  const removeStorage = () => globalThis.removeEventListener?.("storage", onStorage);
  const unlistenDom = listenForDomToolsetEvent(COMPOUND_LAYOUT_SETTINGS_EVENT, (event) => {
    if (isCompoundLayoutSettings(event.detail)) handler(event.detail);
  });
  if (!isDesktopRuntime()) {
    return () => { unlistenDom(); removeStorage(); };
  }
  const unlistenTauri = await listenTauriEvent<CompoundLayoutSettings>(COMPOUND_LAYOUT_SETTINGS_EVENT, (event) => {
    if (isCompoundLayoutSettings(event.payload)) handler(event.payload);
  });
  return () => {
    removeStorage();
    unlistenDom();
    unlistenTauri();
  };
}
