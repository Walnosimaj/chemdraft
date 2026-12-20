import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DefaultNativeTextStyle,
  applyPatch,
  applyPatches,
  createDocumentHistory,
  ChemDraftSyntheticStylePreset,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type DocumentObject,
  type FlattenWarning,
  type GraphicObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  projectGraphicObjectPoint
} from "@chemdraft/art-engine";
import {
  nativeMoleculeRings
} from "@chemdraft/layout-engine";
import { inchRulerUnit } from "@chemdraft/viewport-engine";
import { isValidToolsetCommandId } from "@chemdraft/toolset-registry";
import {
  allShellCommands,
  atomElementActions,
  atomNicknameLabelActions,
  createLayerActions,
  createQuickActions,
  editActions,
  normalizeHexColor,
  nicknameLabelByCommandId,
  objectColorForCommand,
  objectCustomColorCommandId,
  objectGradientDeleteStopCommandId,
  objectGradientDeleteStopIndexForCommand,
  objectGradientStopColorCommandId,
  objectGradientStopColorForCommand,
  objectGradientStopOffsetCommandId,
  objectGradientStopOffsetForCommand,
  objectGradientStopOpacityCommandId,
  objectGradientStopOpacityForCommand,
  objectStyleActions,
  pageOrientationActions,
  pageSizeActions,
  allPaletteCommands,
  paletteGroups,
  structureCleanup3dCommandId,
  structureCleanupCommandId,
  structureInteractive3dCommandId,
  structureSpin3dCommandId,
  structureRotate3dCommandId,
  textCustomColorCommandId,
  textStylePatchForCommand,
  textToolbarActions,
  toolbarCustomizationActions,
  viewActions
} from "./commands";
import { sessionUnavailableCommandIds } from "./sessionUnavailableCommands";
import { readMainWindowSources } from "./testSupport/mainWindowSources";
import {
  applyAnalysisToSelectedMolecule,
  applyChargeToolAtNativeAtom,
  applyObjectColorToDocumentObjects,
  applyDocumentObjectProjectedPlaneTilt,
  applyFreeformSingleBondToolAtPoint,
  applyGraphicObjectColorToSelection,
  applyGraphicObjectOpacityToSelection,
  applyNativeAtomElementTarget,
  applyNativeWarningSuppressionToScope,
  applyNativeMoleculeBondOrderTarget,
  applyNativeMoleculeDeleteTarget,
  applySingleBondToolAtPoint,
  CHEMDRAFT_SELECTION_CLIPBOARD_TYPE,
  applyMoleculeRingFillColor,
  applyNativeChainTool,
  applyNativeRingFuseAtBondTarget,
  createNativeArtGraphicObject,
  createPhase4Document,
  createSelectionClipboardPayload,
  groupSelectedDocumentObjects,
  insertAdapterFallbackMolecule,
  insertNativeArtGraphicObject,
  insertNativeSingleBondMolecule,
  insertNativeTemplateMolecule,
  insertNativeTextObject,
  nativeAtomHitRadiusPx,
  nativeBondLengthPx,
  nativeFreehandStrokeDocument,
  nativeGraphicPathEditPoints,
  nativeMoleculeInvalidAtomStates,
  nativePolylinePathDocument,
  openNativeDocument,
  reconcileNativeChargeMarks,
  reorderSelectedDocumentObject,
  selectDocumentObjectWithinGroup,
  selectDocumentObjects,
  selectionBounds,
  selectionClipboardPlainText,
  setDocumentPageOrientation,
  setDocumentPageSize,
  tiltNativeMoleculeProjectedPlane,
  updateNativeGraphicPathHandle
} from "./documentWorkflow";
import {
  MainWindow,
  ObjectLayerContextMenu,
  SelectionLassoOverlay,
  SelectionMarqueeOverlay,
  TapeMeasureOverlay,
  activeNativeTargetShortcutCommand,
  cumulativeObjectResizeScale,
  cumulativeRotationReadoutDegrees,
  electronMarkSpecStatusNoun,
  hoveredNativeTargetShortcutCommand,
  objectResizeReadoutPercent,
  objectResizeInputDraftPercent,
  objectResizeScaleFromDrag,
  applyLayerCommandToDocumentSelection,
  bondDepthContextFromNativeSelection,
  bondDepthRefsFromNativeSelection,
  crossingClearPatchesForObjectLayerPlacement,
  nativeContextMenuSelectionResolutionFromHit,
  nativePlacementRotationDegrees,
  nativeDeleteTargetFromSelectionPart,
  nativeMoleculeCanvasHoverTarget,
  nativeMoleculeObjectAtPoint,
  nativeMoleculeSelectionHasVisibleTargets,
  nativeWarningSuppressionScopeForSelection,
  nativePlaceholderAtomStatus,
  nativePathDirname,
  nativePathJoin,
  nativePathWithBasename,
  isSelectionDoublePress,
  manualRotationDeltaDegrees,
  nativeMoleculeRingSelectionFromPoint,
  planBondDepthPatches,
  reorderSelectedDocumentObjectWithCrossingDefaults,
  nativeMoleculeSelectionDragIntent,
  nativeSelectionWithHitToggled,
  pagePointFromRenderedPageRect,
  documentObjectProjectedPlaneTiltVectorFromDrag,
  initialSelectionClipboardPasteState,
  nextSelectionClipboardPastePlacement,
  parseRotationInputDegrees,
  parseObjectResizeInputPercent,
  projectedPlaneTiltCommitHistory,
  projectedPlaneTiltRadiansFromDrag,
  projectedPlaneTiltReadoutDegrees,
  projectedPlaneTiltReadoutLabel,
  proposalReviewAfterOpen,
  proposalWindowLifecycle,
  settleAnalysisWindowOpen,
  projectedPlaneTiltVectorFromDrag,
  rotationInputHomeDraftDegrees,
  rotationInputDraftDegrees,
  rotationReadoutDegrees,
  applyEraserSweep,
  eraserSweepInSelectionRect,
  eraserSweepStatus,
  flattenWarningMessages,
  graphicArtTransformPreviewSvgDataUrl,
  groupedDragObjectIdsForPointer,
  selectionInSelectionLasso,
  selectionInSelectionRect,
  selectionInSelectionPolygon,
  editorPageSvgSurfaceIncludesObject,
  shouldActivateDocumentObject,
  shouldDragDocumentObject,
  shouldLetSystemClipboardHandleCommand,
  shouldOpenMoleculeEditorFromObjectClick,
  selectionClipboardTextItems,
  visualSelectionBounds,
  shouldUseViewportWheelZoom
} from "./MainWindow";
import { PaletteWindow } from "./PaletteWindow";
import { CommandRegistry } from "@chemdraft/plugin-host";
import { createPluginRuntime } from "./plugins/createPluginRuntime";
import { createToolbarCatalog } from "./toolbars/toolbarCatalog";
import {
  FIXTURE_PLUGIN_PING_COMMAND_ID,
  FIXTURE_PLUGIN_TOOLSET_ID,
  createFixturePluginOptions,
  fixturePluginManifest
} from "./plugins/fixturePlugin";
import type { DesktopToolsetRegistry } from "./toolsets";
import { ToolPalette, cmykToRgbColor, hexToRgbColor, rgbToCmykColor, rgbToHexColor } from "./ToolPalette";
import { createArtInspectorModel, selectedGraphicObjectsForArtInspector } from "./artInspectorModel";
import { createDesktopShortcutRegistry } from "./keyboardShortcuts";
import { applyKeybindingSchemeToCommands, defaultHoverHotkeyCommand } from "./keybindingScheme";
import {
  DEFAULT_TOOLSET_ID,
  PALETTE_COMMAND_CANCEL_EVENT,
  PALETTE_COMMAND_COMMIT_EVENT,
  PALETTE_COMMAND_PREVIEW_EVENT,
  TOOLSET_ACTIVE_TOOL_EVENT,
  TOOLSET_ACTIVE_TOOL_REQUEST_EVENT,
  TOOLSET_TEXT_STYLE_EVENT,
  TOOLSET_TEXT_STYLE_REQUEST_EVENT,
  TOOLSET_WINDOW_STATE_EVENT,
  createPaletteCommandPayload,
  createToolsetActiveToolPayload,
  createToolsetCommandPayload,
  createToolsetTextStylePayload,
  createToolsetWindowStatePayload
} from "./window-manager";
import {
  createDesktopToolsetRegistry,
  desktopToolsetRegistry,
  getToolbarsMenuModel,
  getToolsetCommandGroups,
  getToolsetCommandSpecs,
  getToolsetItemGroups,
  getToolsetToggleActions,
  type ToolbarPaletteItemModel
} from "./toolsets";
import {
  isCompatOnlyArtVariantCommandId,
  TRANSITIONAL_STUB_COMMAND_IDS,
  withStandaloneDrawingToolCommands
} from "./drawingTools";

// Phase 5: widgets are declared as manifest `control` items and read state from context. This
// isolates just a toolset's widget item (no grid commands), the way the old `groups: []` +
// `show*Controls` props rendered only the widget section.
function widgetOnlyItemGroups(toolsetId: string): ToolbarPaletteItemModel[][] {
  return [getToolsetItemGroups(toolsetId).flat().filter((item) => item.primary.type === "control")];
}

function svgLineNumberAttribute(lineMarkup: string, attribute: "x1" | "y1" | "x2" | "y2"): number {
  const match = lineMarkup.match(new RegExp(`${attribute}="([^"]+)"`));
  return Number(match?.[1]);
}

function svgLineLength(lineMarkup: string): number {
  return Math.hypot(
    svgLineNumberAttribute(lineMarkup, "x2") - svgLineNumberAttribute(lineMarkup, "x1"),
    svgLineNumberAttribute(lineMarkup, "y2") - svgLineNumberAttribute(lineMarkup, "y1")
  );
}

function buttonMarkupForCommand(markup: string, commandId: string): string {
  const commandIndex = markup.indexOf(`data-command-id="${commandId}"`);
  if (commandIndex === -1) {
    throw new Error(`Expected markup for command ${commandId}.`);
  }

  const buttonStart = markup.lastIndexOf("<button", commandIndex);
  const buttonEnd = markup.indexOf("</button>", commandIndex);
  return markup.slice(buttonStart, buttonEnd === -1 ? undefined : buttonEnd + "</button>".length);
}

const appCss = readFileSync(new URL("./App.css", import.meta.url), "utf8");
const toolPaletteSource = readFileSync(new URL("./ToolPalette.tsx", import.meta.url), "utf8");
const toolbarTooltipSource = readFileSync(new URL("./toolbars/toolbarTooltip.tsx", import.meta.url), "utf8");
const mainWindowSource = readMainWindowSources();
const exportFormSource = readFileSync(new URL("./dialogs/ExportForm.tsx", import.meta.url), "utf8");
const desktopCapabilitiesSource = readFileSync(
  new URL("../src-tauri/capabilities/default.json", import.meta.url),
  "utf8"
);
const desktopNativeSource = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const paletteWindowSource = readFileSync(new URL("./PaletteWindow.tsx", import.meta.url), "utf8");
const documentWorkflowSource = readFileSync(new URL("./documentWorkflow.ts", import.meta.url), "utf8");
const commandsSource = readFileSync(new URL("./commands.ts", import.meta.url), "utf8");
const desktopToolsetsSource = readFileSync(new URL("./toolsets/desktop-toolsets.json", import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const sevenCarbonVisibleCdxml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="External CDXML Fixture">
  <page id="page_001" BoundingBox="0 0 792 612">
    <fragment id="1" BoundingBox="145.6553 124.875 224.6208 168.0677">
      <n id="2" p="157.6553 130.875"/>
      <n id="3" p="157.6553 147.375"/>
      <n id="4" p="173.2089 152.8828"/>
      <n id="5" p="183.5926 140.0599"/>
      <n id="6" p="199.1462 145.5677"/>
      <n id="7" p="199.1462 162.0677"/>
      <n id="8" p="212.6208 136.0448"/>
      <b id="9" B="2" E="3" Order="1"/>
      <b id="10" B="3" E="4" Order="1"/>
      <b id="11" B="4" E="5" Order="1"/>
      <b id="12" B="5" E="6" Order="1"/>
      <b id="13" B="6" E="7" Order="1"/>
      <b id="14" B="6" E="8" Order="1"/>
    </fragment>
  </page>
</CDXML>`;

// The fixture toolset is contributed by a real plugin now (not baked into the core
// manifest), so tests that assert on it compose it through the runtime + catalog exactly
// like MainWindow does.
function buildRegistryWithFixture(): DesktopToolsetRegistry {
  const runtime = createPluginRuntime({
    commandRegistry: new CommandRegistry(),
    getActiveDocument: () => undefined
  });
  runtime.registerPlugin(fixturePluginManifest, createFixturePluginOptions());
  const catalog = createToolbarCatalog();
  catalog.setPluginToolsets(runtime.listPluginToolsets());
  return catalog.registry();
}

describe("ChemDraft desktop shell", () => {
  it("defines a canonical desktop design-token layer in App.css", () => {
    [
      "--cd-bg-app",
      "--cd-bg-canvas",
      "--cd-bg-panel",
      "--cd-bg-page",
      "--cd-border",
      "--cd-text-primary",
      "--cd-text-secondary",
      "--cd-text-muted",
      "--cd-accent",
      "--cd-accent-text",
      "--cd-bg-hover",
      "--cd-bg-active",
      "--cd-bg-selected",
      "--cd-focus-ring",
      "--cd-control-height",
      "--cd-tool-size",
      "--cd-radius-control"
    ].forEach((tokenName) => {
      expect(appCss).toContain(`${tokenName}:`);
    });

    expect(appCss).toContain("--chrome: var(--cd-bg-panel-raised);");
    expect(appCss).toContain("--canvas: var(--cd-bg-app);");
    expect(appCss).toContain("--accent: var(--cd-accent);");
    expect(appCss).toMatch(/\.native-crossing-hit-target\s*{[^}]*pointer-events:\s*none;/s);
    expect(appCss).toContain(".native-bond-hover-decorator");
    expect(appCss).not.toMatch(/\.native-bond-line\s*{[^}]*vector-effect:\s*non-scaling-stroke;/s);
    expect(appCss).toMatch(/\.native-bond-hit-target\s*{[^}]*vector-effect:\s*non-scaling-stroke;/s);
    // The crossing knockout masks the visible bond, so it must scale with the bond (no
    // non-scaling-stroke) — same decision as .native-bond-line, kept in sync here.
    expect(appCss).not.toMatch(/\.native-bond-knockout\s*{[^}]*vector-effect:\s*non-scaling-stroke;/s);
    // The bond highlight is no longer driven by CSS :hover (a second opinion that used the
    // DOM catcher's geometry); it is rendered from the resolver result so it matches the
    // click target. The old :hover decorator rule must be gone, and the new resolver-driven
    // class must exist.
    expect(appCss).not.toMatch(/g\[data-bond-layer-id\]:hover/);
    expect(appCss).toMatch(/\.native-bond-hover\s*{[^}]*stroke-opacity:\s*0\.32;/s);
    expect(appCss).not.toContain(".native-bond-hit-target:hover");
    expect(appCss).not.toContain(".native-atom-hit-target:hover");
    expect(appCss).toMatch(/\.graphic-glyph-hit-target\s*{[^}]*pointer-events:\s*stroke;/s);
    expect(appCss).toMatch(/\.graphic-object,\s*\.graphic-visual-shell,\s*\.graphic-glyph-shell\s*{[^}]*pointer-events:\s*none;/s);
    expect(appCss).toMatch(/\.graphic-glyph-stroke\s*{[^}]*pointer-events:\s*visiblePainted;/s);
    expect(appCss).toMatch(/\.graphic-glyph-shape,\s*\.graphic-glyph-projected-shape,\s*\.graphic-glyph-path\s*{[^}]*pointer-events:\s*visiblePainted;/s);
    expect(appCss).toMatch(/\.graphic-glyph-hit-target\[data-graphic-hit-fill="true"\]\s*{[^}]*pointer-events:\s*all;/s);
  });

  it("keeps floating analysis report text selectable for ordinary Cmd/Ctrl+C", () => {
    const cssWithoutComments = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(cssWithoutComments).toMatch(
      /\.plugin-panel-content\s*{[^}]*user-select:\s*text;[^}]*-webkit-user-select:\s*text;/s
    );
    expect(cssWithoutComments).not.toMatch(/\.plugin-report\s*{[^}]*user-select:\s*none/s);
    expect(mainWindowSource).toContain("!isDesktopRuntime() ? (");
    expect(mainWindowSource).not.toContain("onOpenAsWindow=");
  });

  it("associates analysis windows with the main document instead of global always-on-top", () => {
    expect(desktopNativeSource).toContain("builder.parent(&main)");
    expect(desktopNativeSource).toContain("ns_window.setLevel(NSNormalWindowLevel)");
    expect(desktopNativeSource).toContain("analysis_window_initial_position");
    expect(desktopNativeSource).not.toMatch(
      /fn configure_analysis_window[\s\S]*?setLevel\(NSFloatingWindowLevel\)/
    );
  });

  it("opens analysis windows without focus and lends focus only to their editable controls", () => {
    const buildPanel = desktopNativeSource.split("fn build_or_show_plugin_panel<")[1]!.split("fn reveal_plugin_panel<")[0]!;
    expect(buildPanel).toContain(".focused(false)");
    expect(buildPanel).toContain("reveal_plugin_panel(&target)");
    expect(desktopNativeSource).not.toContain("focus_after_show");
    expect(desktopNativeSource).toContain("validate_plugin_panel_focus_caller(window.label())?");
    expect(desktopNativeSource).toMatch(/async fn set_plugin_panel_input_focus\(/);
    expect(mainWindowSource).toContain("showProposalReview(false);");
    expect(mainWindowSource).toMatch(/title: panel\.report\.title \|\| panel\.title,\s*focus: false/);
  });

  it("opens proposal review on arrival, updates it in place, and closes it when the queue empties", () => {
    expect(proposalWindowLifecycle(0, 0)).toBe("idle");
    expect(proposalWindowLifecycle(0, 1)).toBe("open");
    expect(proposalWindowLifecycle(1, 2)).toBe("open");
    expect(proposalWindowLifecycle(2, 1)).toBe("update");
    expect(proposalWindowLifecycle(1, 0)).toBe("close");
  });

  it("marks the proposal window open only after its native open succeeds", async () => {
    const errors: string[] = [];
    const opened = await settleAnalysisWindowOpen(
      () => Promise.reject(new Error("window creation refused")),
      (message) => errors.push(message)
    );
    expect(opened).toBe(false);
    expect(errors).toEqual(["window creation refused"]);
    // A failed open leaves the badge reachable: the window is not marked open.
    expect(proposalReviewAfterOpen({ pending: 2, windowOpen: false }, opened)).toEqual({
      pending: 2,
      windowOpen: false
    });
    // It also clears a stale "open" left from an earlier window that is no longer showing.
    expect(proposalReviewAfterOpen({ pending: 2, windowOpen: true }, false).windowOpen).toBe(false);

    await expect(settleAnalysisWindowOpen(() => Promise.resolve(), () => undefined)).resolves.toBe(true);
    expect(proposalReviewAfterOpen({ pending: 2, windowOpen: false }, true).windowOpen).toBe(true);
    // Every proposal was handled while the open was in flight: nothing to show, nothing open.
    expect(proposalReviewAfterOpen({ pending: 0, windowOpen: false }, true).windowOpen).toBe(false);
  });

  it("keeps paint containment off the transformed document board (WKWebView ghost pixels)", () => {
    // `contain: paint` on .document-board — an element that also carries the pan transform —
    // makes WKWebView under-invalidate removals of chrome that overhangs an object's box
    // (rotate/tilt handles, path edit dots), leaving partial ghost pixels on the canvas.
    // Layout containment alone is fine, and .page still carries `contain: paint` safely
    // because it has no transform. Verified by live bisect on macOS WKWebView (2026-07-31).
    const appCssWithoutComments = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(appCssWithoutComments).toMatch(/\.document-board\s*{[^}]*transform:\s*translate\(/s);
    expect(appCssWithoutComments).toMatch(/\.document-board\s*{[^}]*contain:\s*layout;/s);
    expect(appCssWithoutComments).not.toMatch(/\.document-board\s*{[^}]*contain:[^;}]*paint/s);
    expect(appCssWithoutComments).toMatch(/\.page\s*{[^}]*contain:\s*paint;/s);
    // A rotated graphic must not keep a standing compositing layer: `will-change`
    // on [data-art-z-rotation] shells made chrome unmounting around any once-rotated
    // arrow leave ghost pixels (same WKWebView under-invalidation family). The hint
    // stays scoped to live drags via [data-art-transform-preview].
    expect(appCssWithoutComments).not.toMatch(/\[data-art-z-rotation\]\s*{[^}]*will-change/s);
    expect(appCssWithoutComments).toMatch(/\.graphic-object\[data-art-transform-preview="true"\]\s*{[^}]*will-change:\s*transform/s);
    // Chrome must composite while mounted (pixels stay out of the page layer), and the
    // dismissal scrub must stay wired: together they prevent and erase chrome ghosts.
    expect(appCssWithoutComments).toMatch(/\.object-transform-frame\s*{[^}]*will-change:\s*transform/s);
    expect(appCssWithoutComments).toMatch(/\.graphic-object\[data-graphic-interaction-mode\]\s*{[^}]*will-change:\s*transform/s);
    expect(mainWindowSource).toContain('page.style.setProperty("--cd-bg-page"');
  });

  it("ships no self-driving diagnostic in the app entry point", () => {
    // A document-mutating probe (synthetic drags + edit.undo, window pinning) must not be reachable
    // from a shipped build: a URL-parameter gate around a dynamic import still emits the chunk.
    const mainSource = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
    expect(mainSource).not.toContain("ghostProbe");
    expect(existsSync(new URL("./ghostProbe.ts", import.meta.url))).toBe(false);
    // And the capabilities it alone needed are gone with it.
    expect(desktopCapabilitiesSource).not.toContain("allow-set-always-on-top");
    expect(desktopCapabilitiesSource).not.toContain("allow-set-visible-on-all-workspaces");
  });

  it("documents the async macOS Close Tab routing race and the actual palette behavior during close prompts", () => {
    expect(mainWindowSource).toContain("macOS Close Tab routing uses has_multiple_document_tabs from this async menu push");
    expect(mainWindowSource).toContain("Cmd+N then immediate Cmd+W can hide the window");
    expect(mainWindowSource).toContain("autosave keeps both tabs, so nothing is lost");
    const checklist = readFileSync("docs/manual-stress-checklist.md", "utf8");
    expect(checklist).toContain("native Save/Don’t Save/Cancel prompt blocks document actions and stays above floating native palettes");
    expect(checklist).not.toContain("modal hides native palettes");
  });

  it("only autosaves the document session after a clean read of it", () => {
    // Rust distinguishes "no session yet" from a failed read so a failure cannot be answered by
    // writing the blank startup document over a session we merely failed to decode. The gate is
    // what honours that: it must be set in the success path and checked before every save.
    expect(mainWindowSource).toContain("documentSessionSaveEnabledRef");
    expect(mainWindowSource).toMatch(/if \(!documentSessionHydratedRef\.current \|\| !documentSessionSaveEnabledRef\.current\)/);

    const lines = mainWindowSource.split("\n");
    const enablingLine = lines.findIndex((line) => line.includes("documentSessionSaveEnabledRef.current = true"));
    expect(enablingLine).toBeGreaterThan(-1);
    // Exactly one place may open the gate, so the checks below describe the whole rule.
    expect(lines.filter((line) => line.includes("documentSessionSaveEnabledRef.current = true"))).toHaveLength(1);
    // It must sit inside the `.then(...)` — before the `.catch(`/`.finally(` that also run after a
    // rejection — so a failed read leaves the gate closed.
    const thenLine = lines.findIndex((line) => line.includes("void loadDocumentSession()"));
    const catchLine = lines.findIndex((line, index) => index > thenLine && line.includes(".catch("));
    expect(thenLine).toBeGreaterThan(-1);
    expect(catchLine).toBeGreaterThan(thenLine);
    expect(enablingLine).toBeGreaterThan(thenLine);
    expect(enablingLine).toBeLessThan(catchLine);

    // Unreadable payloads are kept for recovery; an unreadable outer envelope closes autosave.
    const restoreLine = lines.findIndex((line) => line.trim() === "await restore();");
    expect(restoreLine).toBeGreaterThan(thenLine);
    expect(enablingLine).toBeGreaterThan(restoreLine);
    expect(mainWindowSource).toContain('if (raw !== undefined && raw !== null) throw new Error("Unreadable session envelope")');
    expect(mainWindowSource).toContain("unrestoredSessionTabsRef.current = skipped");
    expect(mainWindowSource).toContain("documentSessionRestoreCandidates(envelope)");
    expect(mainWindowSource).toContain('setKeptDrawingsPrompt("notice")');
    expect(mainWindowSource).not.toContain('action.id === "document.saveUnrestoredTabs"');
    expect(mainWindowSource).not.toContain('action.id === "document.discardUnrestoredTabs"');
  });

  it("keeps toolbar 3D cleanup separate from projected-plane rotate without conformer imports", () => {
    const implementationSource = [mainWindowSource, documentWorkflowSource].join("\n");

    expect(desktopToolsetsSource).toContain(structureCleanup3dCommandId);
    expect(desktopToolsetsSource).toContain('"title": "3D Cleanup"');
    // 3D Cleanup is wired now: the manifest no longer disables it, and the handler routes through
    // the lazy engine re-layout instead of the old stub status.
    expect(desktopToolsetsSource).not.toContain('"disabledReason": "requires conformer-backed 3D cleanup engine"');
    expect(desktopToolsetsSource).not.toContain('"commandId": "structure.rotate3d"');
    expect(desktopToolsetsSource).not.toContain('"title": "3D Rotate"');
    expect(mainWindowSource).toContain("cleanUpSelectedStructure3d");
    expect(mainWindowSource).toContain("applyNativeMoleculeEngineRelayout");
    expect(mainWindowSource).toContain("relayoutMolfile2D");
    expect(mainWindowSource).not.toContain("tool.id === structureRotate3dCommandId");
    expect(implementationSource).toContain("tiltNativeMoleculeProjectedPlane");
    expect(implementationSource).toContain("tiltNativeMoleculePartsProjectedPlane");
    expect(mainWindowSource).toContain("selectedFragmentBounds ? documentObjectCenter(selectedFragmentBounds) : documentObjectCenter(object)");
    expect(mainWindowSource).toContain('title={`3D rotate ${transformTargetLabel}`}');
    expect(mainWindowSource).toContain('data-tilt3d-icon="circular-arrow"');
    expect(appCss).toMatch(/\.object-tilt3d-handle\s*{[^}]*color:\s*var\(--cd-accent\);/s);
    expect(appCss).toContain(".object-tilt3d-arrowhead");
    // NOTE: a blanket "no conformer imports" assertion used to live here, but the Spin 3D
    // feature now legitimately uses the conformer worker/OCL adapter in MainWindow's overlay
    // path (and SMILES paste references OpenChemLib in a status message). 3D Cleanup itself now
    // lazy-loads the same adapter for its clean re-layout — asserted above.
  });

  it("renders compact web-preview workspace regions with a floating fallback palette", () => {
    const markup = renderToStaticMarkup(createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: false }));

    expect(markup).toContain("app-shell");
    expect(markup).not.toContain("dev-browser-menu-shell");
    expect(markup).not.toContain("dev-browser-menu-bar");
    expect(markup).not.toContain('data-dev-browser-menu-bar="true"');
    expect(markup).toContain("web-floating-palette");
    expect(markup).toContain("data-floating-palette");
    expect(markup).toContain("tool-palette");
    expect(markup).toContain("canvas-region");
    expect(markup).toContain("rulers-visible");
    expect(markup).toContain("document-rulers-overlay");
    expect(markup).toContain("ruler-top");
    expect(markup).toContain("crosshair-axis-vertical");
    expect(markup).toContain("crosshair-tick-quarter");
    expect(markup).toContain("document-board without-rulers");
    // The browser build recreates the native menu in-viewport (no OS menu on the web).
    expect(markup).toContain("menu-bar");
    expect(markup).toContain('aria-label="Application menu"');
    expect(markup).toContain('data-menu-section="file"');
    expect(markup).toContain('data-menu-section="view"');
    expect(markup).toContain('data-menu-section="analyze"');
    expect(markup).not.toContain("command-bar");
    expect(markup).not.toContain("statusbar");
    expect(markup).not.toContain("EditorAdapter not connected");
    expect(markup).not.toContain("tool-palette docked");
    expect(markup.indexOf("web-floating-palette")).toBeLessThan(markup.indexOf('class="workspace workspace-with-tabs"'));
    expect(markup).toContain('role="tablist" aria-label="Open documents"');
    expect(markup).toContain('aria-label="New tab" title="New tab"');
    expect(markup.indexOf('class="document-tab-strip"')).toBeLessThan(markup.indexOf('class="canvas-region'));
  });

  it("keeps the browser-only menu bar out of Tauri runtime renders", () => {
    const tauriGlobal = globalThis as typeof globalThis & { __TAURI__?: unknown };
    tauriGlobal.__TAURI__ = {};
    try {
      const markup = renderToStaticMarkup(
        createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: false })
      );

      expect(markup).toContain("web-shell");
      expect(markup).not.toContain("dev-browser-menu-shell");
      expect(markup).not.toContain('data-dev-browser-menu-bar="true"');
      expect(markup).not.toContain("dev-browser-menu-bar");
    } finally {
      delete tauriGlobal.__TAURI__;
    }
  });

  it("renders the main desktop document window without an in-window palette by default", () => {
    // Simulate the Tauri desktop runtime: the native OS menu owns the menus there, so the
    // in-viewport menu bar (a browser-only fallback) must stay hidden.
    const tauriGlobal = globalThis as { __TAURI_INTERNALS__?: unknown };
    tauriGlobal.__TAURI_INTERNALS__ = {};
    try {
      const markup = renderToStaticMarkup(
        createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: true })
      );

      expect(markup).toContain("app-shell");
      expect(markup).toContain("native-shell");
      expect(markup).toContain("canvas-region");
      expect(markup).toContain("rulers-visible");
      expect(markup).toContain("document-rulers-overlay");
      expect(markup).toContain("ruler-top");
      expect(markup).toContain('data-zoom-surface="document"');
      expect(markup).toContain('data-can-undo="false"');
      expect(markup).toContain('data-can-redo="false"');
      expect(markup).toContain("crosshair-axis-horizontal");
      expect(markup).toContain("crosshair-tick-half");
      expect(markup).toContain("document-board without-rulers");
      expect(markup).not.toContain("menu-bar");
      expect(markup).not.toContain("command-bar");
      expect(markup).not.toContain("tool-palette");
      expect(markup).not.toContain("drawer-rail");
      expect(markup).not.toContain("statusbar");
    } finally {
      delete tauriGlobal.__TAURI_INTERNALS__;
    }
  });

  it("keeps viewport zoom reserved for trackpad pinch and command-style wheel gestures", () => {
    expect(shouldUseViewportWheelZoom({ ctrlKey: true, metaKey: false, deltaY: -42 } as globalThis.WheelEvent)).toBe(true);
    expect(shouldUseViewportWheelZoom({ ctrlKey: false, metaKey: true, deltaY: 42 } as globalThis.WheelEvent)).toBe(true);
    expect(shouldUseViewportWheelZoom({ ctrlKey: false, metaKey: false, deltaY: 42 } as globalThis.WheelEvent)).toBe(false);
    expect(shouldUseViewportWheelZoom({ ctrlKey: true, metaKey: false, deltaY: 0 } as globalThis.WheelEvent)).toBe(false);
  });

  it("resolves native molecule hover targets from page geometry instead of fragile SVG event targets", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Hover Target"), { x: 200, y: 220 });
    const document = insertNativeSingleBondMolecule(first, { x: 200, y: 220 });

    expect(nativeMoleculeCanvasHoverTarget(document, { x: 200, y: 220 })).toMatchObject({
      objectId: "mol_bond_002",
      kind: "bond",
      bondId: "bond_001"
    });
    expect(nativeMoleculeCanvasHoverTarget(document, { x: 200 - nativeBondLengthPx / 2, y: 220 })).toMatchObject({
      objectId: "mol_bond_002",
      kind: "atom",
      atomId: "atom_001"
    });
    expect(nativeMoleculeCanvasHoverTarget(document, { x: 24, y: 24 })).toBeUndefined();
  });

  it("finds a native molecule by bounds for whole-molecule double-clicks inside ring interiors", () => {
    const first = insertNativeTemplateMolecule(createPhase4Document("Double Click Bounds"), { x: 300, y: 300 }, "benzene");
    const document = insertNativeTemplateMolecule(first, { x: 300, y: 300 }, "benzene");

    expect(nativeMoleculeObjectAtPoint(document.pages[0].objects, { x: 300, y: 300 })?.id).toBe("mol_template_002");
    expect(nativeMoleculeObjectAtPoint(document.pages[0].objects, { x: 24, y: 24 })).toBeUndefined();
  });

  it("detects a whole-molecule double-press by resolved molecule, not just screen distance", () => {
    // The whole-molecule double-click must not depend solely on event.detail (unreliable once
    // the first press mutates selection) nor on a tight screen distance (a small low-zoom
    // molecule spans more than the fallback radius). Two presses resolving to the SAME molecule
    // within the time window count, even when they land on different visible parts.
    const onMolecule = { time: 1_000, x: 200, y: 220, objectId: "mol_bond_001" };

    // Same molecule, well beyond the 6px screen fallback (opposite ends of a low-zoom bond).
    expect(isSelectionDoublePress(onMolecule, { time: 1_180, x: 240, y: 220, objectId: "mol_bond_001" })).toBe(true);
    // Same molecule but too slow → two deliberate single clicks.
    expect(isSelectionDoublePress(onMolecule, { time: 1_600, x: 201, y: 220, objectId: "mol_bond_001" })).toBe(false);
    // A different molecule → not a double-press, even at the same instant/spot.
    expect(isSelectionDoublePress(onMolecule, { time: 1_100, x: 201, y: 220, objectId: "mol_bond_002" })).toBe(false);
    // No resolved molecule on either side → tight SCREEN-distance fallback (empty canvas).
    const empty = { time: 1_000, x: 200, y: 220 };
    expect(isSelectionDoublePress(empty, { time: 1_180, x: 203, y: 222 })).toBe(true);
    expect(isSelectionDoublePress(empty, { time: 1_180, x: 240, y: 220 })).toBe(false);
    // No prior press → never a double-press.
    expect(isSelectionDoublePress(undefined, onMolecule)).toBe(false);
  });

  it("converts captured window hover coordinates through the rendered page rectangle", () => {
    expect(pagePointFromRenderedPageRect(
      { left: 120, top: 80 },
      2,
      { x: 340, y: 300 }
    )).toEqual({ x: 110, y: 110 });
    expect(pagePointFromRenderedPageRect(
      { left: 120, top: 80 },
      0,
      { x: 340, y: 300 }
    )).toEqual({ x: 220, y: 220 });
  });

  it.each(["windows", "macos", "linux"] as const)("renders the floating toolbar close button on %s", (platform) => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow, { platform }));
    const button = markup.match(/<button\b[^>]*class="palette-close-button[^"]*"[^>]*>.*?<\/button>/)?.[0] ?? "";

    expect(markup).toContain(`class="palette-title" data-platform="${platform}"`);
    if (platform === "windows") {
      expect(button).toContain('class="palette-close-button palette-close-button--end"');
      expect(button).toContain('aria-label="Close Main"');
      expect(button).toContain('title="Close"');
      expect(button).toContain('<span aria-hidden="true">×</span>');
    } else {
      expect(button).toContain('class="palette-close-button"');
      expect(button).not.toContain("palette-close-button--end");
      expect(button).toContain('aria-label="Hide Main Toolbar"');
      expect(button).not.toContain("×");
    }
  });

  it("renders the native palette route as an independent palette-only surface", () => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow, { platform: "macos" }));

    expect(markup).toContain("palette-window-shell");
    expect(markup).toContain("data-palette-drag-surface");
    expect(markup).not.toContain("data-tauri-drag-region");
    // The shell's grip rail (close button on top) replaces the in-content grip and the title row.
    expect(markup).not.toContain("data-palette-content-drag-grip");
    expect(markup).toContain('data-palette-window-grip="true"');
    expect(markup).toContain("palette-close-button");
    expect(markup).toContain('aria-label="Hide Main Toolbar"');
    expect(markup).toContain("Main");
    expect(markup).toContain("tool-palette");
    expect(markup).toContain("main-style-palette");
    expect(markup).toContain('data-tool-palette-orientation="horizontal"');
    expect(buttonMarkupForCommand(markup, "tool.select")).toContain('data-active="true"');
    expect(buttonMarkupForCommand(markup, "tool.text")).not.toContain('data-active="true"');
    expect(markup).toContain('data-toolbar-style-controls="main"');
    expect(markup).toContain('aria-label="Text font"');
    expect(markup).toContain('aria-label="Text size"');
    expect(markup).toContain('aria-label="Text color"');
    expect(markup).toContain("toolbar-color-swatch");
    expect(markup).toContain('data-command-id="text.color.black"');
    expect(markup).toContain('data-command-id="text.color.green"');
    expect(markup).not.toContain('data-command-id="text.color.cyan"');
    expect(markup).not.toContain('data-color-picker="true"');
    expect(markup).not.toContain('data-color-picker-trigger="true"');
    expect(markup).not.toContain('aria-label="Open text color picker"');
    expect(markup).toContain('aria-label="Text style"');
    expect(markup).toContain('aria-label="Text alignment"');
    expect(markup).toContain('data-command-id="text.script.subscript"');
    expect(markup).toContain('data-command-id="text.script.superscript"');
    expect(markup).toContain('data-command-id="text.align.left"');
    expect(markup).toContain(`data-toolset-id="${DEFAULT_TOOLSET_ID}"`);
    expect(markup).not.toContain("app-shell");
    expect(markup).not.toContain("canvas-region");
    expect(markup).not.toContain("utility-drawer");
    expect(appCss).toContain("width: calc(var(--cd-control-height) * 4 + var(--cd-space-2) * 3);");
    expect(appCss).toContain("grid-template-columns: 170px 70px auto;");
    expect(appCss).toContain("appearance: none;");
    expect(appCss).toContain("linear-gradient(45deg, transparent 50%, var(--cd-text-secondary) 50%)");
    expect(appCss).toContain("min-width: 70px;");
    expect(appCss).toContain("font-variant-numeric: tabular-nums;");
  });

  it("renders in-window fallback palette titles as explicit drag surfaces", () => {
    const markup = renderToStaticMarkup(createElement(MainWindow, { nativePalette: false }));

    expect(markup).toContain('aria-label="Floating Main Toolbar"');
    expect(markup).toContain('aria-label="Floating Art Toolbar"');
    expect(markup).toContain('data-palette-title-drag-surface="true"');
    expect(markup).toContain('data-web-palette-drag-region="true"');
    expect(markup).toContain("palette-title-label");
  });

  it("keeps every non-canvas panel out of the document window by default", () => {
    const markup = renderToStaticMarkup(
      createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: true })
    );

    expect(markup).not.toContain("utility-drawer");
    expect(markup).not.toContain("drawer-title");
    expect(markup).not.toContain("adapter-state");
    expect(markup).not.toContain("margin-guide");
  });

  it("hides the crosshair overlay and page grid together", () => {
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialCrosshairsVisible: false,
        initialPaletteMode: "floating",
        nativePalette: true
      })
    );

    expect(markup).toContain("crosshairs-hidden");
    expect(markup).not.toContain("crosshairs-visible");
    expect(markup).not.toContain("crosshair-overlay");
    expect(markup).not.toContain("crosshair-tick");
  });

  it("can render the document workspace with rulers hidden", () => {
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialPaletteMode: "floating",
        initialRulersVisible: false,
        nativePalette: true
      })
    );

    expect(markup).toContain("canvas-region");
    expect(markup).not.toContain("rulers-visible");
    expect(markup).not.toContain("document-rulers-overlay");
    expect(markup).not.toContain("ruler-top");
  });

  it("renders the selection marquee in scaled page coordinates", () => {
    const markup = renderToStaticMarkup(
      createElement(SelectionMarqueeOverlay, {
        startPoint: { x: 20, y: 30 },
        latestPoint: { x: 70, y: 90 }
      })
    );

    expect(markup).toContain("selection-marquee");
    expect(markup).toContain("left:calc(20px * var(--page-scale))");
    expect(markup).toContain("top:calc(30px * var(--page-scale))");
    expect(markup).toContain("width:calc(50px * var(--page-scale))");
    expect(markup).toContain("height:calc(60px * var(--page-scale))");
  });

  it("renders the lasso overlay in page coordinates", () => {
    const markup = renderToStaticMarkup(
      createElement(SelectionLassoOverlay, {
        points: [
          { x: 20, y: 30 },
          { x: 70, y: 35 },
          { x: 65, y: 90 }
        ],
        latestPoint: { x: 22, y: 88 },
        pageWidth: 792,
        pageHeight: 612
      })
    );

    expect(markup).toContain("selection-lasso-surface");
    expect(markup).toContain('viewBox="0 0 792 612"');
    expect(markup).toContain("width:calc(792px * var(--page-scale))");
    expect(markup).toContain("height:calc(612px * var(--page-scale))");
    expect(markup).toContain('d="M 20 30 L 70 35 L 65 90 L 22 88 Z"');
  });

  it("renders the tape measure overlay in ruler units", () => {
    const markup = renderToStaticMarkup(
      createElement(TapeMeasureOverlay, {
        measurement: {
          startPoint: { x: 96, y: 96 },
          latestPoint: { x: 288, y: 96 },
          constrained: true,
          dragging: false
        },
        pageWidth: 816,
        pageHeight: 1056,
        rulerUnit: inchRulerUnit
      })
    );

    expect(markup).toContain("tape-measure-overlay");
    expect(markup).toContain('data-tape-measure-constrained="true"');
    expect(markup).toContain('viewBox="0 0 816 1056"');
    expect(markup).toContain('x1="96"');
    expect(markup).toContain('x2="288"');
    expect(markup).toContain(">2.00 in</div>");
  });

  it("selects every whole native molecule inside a marquee instead of keeping only the first one", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Multi Marquee"), { x: 220, y: 240 });
    const second = insertNativeSingleBondMolecule(first, { x: 320, y: 240 });
    const molecules = second.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const bounds = molecules.reduce(
      (rect, molecule) => ({
        left: Math.min(rect.left, molecule.x),
        top: Math.min(rect.top, molecule.y),
        right: Math.max(rect.right, molecule.x + molecule.width),
        bottom: Math.max(rect.bottom, molecule.y + molecule.height)
      }),
      { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: 0, bottom: 0 }
    );
    const selection = selectionInSelectionRect(second.pages[0].objects, {
      x: bounds.left - 4,
      y: bounds.top - 4
    }, {
      x: bounds.right + 4,
      y: bounds.bottom + 4
    });

    expect(selection.objectIds).toEqual(molecules.map((molecule) => molecule.id));
    expect(selection.nativeSelection).toBeUndefined();
  });

  it("selects every whole native molecule inside a lasso polygon", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Multi Lasso"), { x: 220, y: 240 });
    const second = insertNativeSingleBondMolecule(first, { x: 320, y: 240 });
    const molecules = second.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const bounds = molecules.reduce(
      (rect, molecule) => ({
        left: Math.min(rect.left, molecule.x),
        top: Math.min(rect.top, molecule.y),
        right: Math.max(rect.right, molecule.x + molecule.width),
        bottom: Math.max(rect.bottom, molecule.y + molecule.height)
      }),
      { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: 0, bottom: 0 }
    );
    const selection = selectionInSelectionLasso(second.pages[0].objects, [
      { x: bounds.left - 6, y: bounds.top - 8 },
      { x: bounds.right + 8, y: bounds.top - 4 },
      { x: bounds.right + 4, y: bounds.bottom + 8 },
      { x: bounds.left - 8, y: bounds.bottom + 6 }
    ]);

    expect(selection.objectIds).toEqual(molecules.map((molecule) => molecule.id));
    expect(selection.nativeSelection).toBeUndefined();
  });

  it("promotes marquee, lasso, and drag hits on grouped native molecules to the group", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Grouped Molecule Selection"), { x: 220, y: 240 });
    const second = insertNativeSingleBondMolecule(first, { x: 360, y: 260 });
    const molecules = second.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const grouped = groupSelectedDocumentObjects(selectDocumentObjects(
      second,
      second.pages[0].id,
      molecules.map((molecule) => molecule.id)
    ));
    const groupId = grouped.selection.objectIds[0];
    const child = grouped.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.id === molecules[0].id
    );
    const atom = child?.atoms[0];
    if (!groupId || !child || !atom) {
      throw new Error("Expected grouped molecule fixture.");
    }

    const rectSelection = selectionInSelectionRect(grouped.pages[0].objects, {
      x: atom.x - 3,
      y: atom.y - 3
    }, {
      x: atom.x + 3,
      y: atom.y + 3
    });
    const lassoSelection = selectionInSelectionLasso(grouped.pages[0].objects, [
      { x: atom.x - 5, y: atom.y - 5 },
      { x: atom.x + 5, y: atom.y - 5 },
      { x: atom.x + 5, y: atom.y + 5 },
      { x: atom.x - 5, y: atom.y + 5 }
    ]);

    expect(rectSelection).toEqual({ objectIds: [groupId], nativeSelection: undefined });
    expect(lassoSelection).toEqual({ objectIds: [groupId], nativeSelection: undefined });
    expect(nativeMoleculeSelectionDragIntent(
      grouped,
      child.id,
      undefined,
      { kind: "atom", atomId: atom.id, distanceToPointer: 0 }
    )).toEqual({ kind: "whole-object" });
    expect(groupedDragObjectIdsForPointer(grouped, child.id)).toEqual(molecules.map((molecule) => molecule.id));

    const drilledIntoChild = selectDocumentObjectWithinGroup(grouped, child.id);
    expect(drilledIntoChild.selection.objectIds).toEqual([child.id]);
    expect(groupedDragObjectIdsForPointer(drilledIntoChild, child.id)).toBeUndefined();
    expect(nativeMoleculeSelectionDragIntent(
      drilledIntoChild,
      child.id,
      undefined,
      { kind: "atom", atomId: atom.id, distanceToPointer: 0 }
    )).toEqual({ kind: "whole-object" });
  });

  it("does not pull adjacent text into a molecule marquee unless the text box is enclosed", () => {
    const withMolecule = insertNativeSingleBondMolecule(createPhase4Document("Marquee Text Guard"), { x: 220, y: 240 });
    const withText = insertNativeTextObject(withMolecule, { x: 264, y: 212 }, "hello");
    const molecule = withText.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const text = withText.pages[0].objects.find((object): object is DocumentObject =>
      object.type === "text" && object.text === "hello"
    );
    if (!molecule || !text) {
      throw new Error("Expected molecule and text fixtures.");
    }
    const moleculeSelection = selectionInSelectionRect(withText.pages[0].objects, {
      x: molecule.x - 4,
      y: molecule.y - 4
    }, {
      x: molecule.x + molecule.width + 4,
      y: molecule.y + molecule.height + 4
    });
    const fullSelection = selectionInSelectionRect(withText.pages[0].objects, {
      x: Math.min(molecule.x, text.x) - 4,
      y: Math.min(molecule.y, text.y) - 4
    }, {
      x: Math.max(molecule.x + molecule.width, text.x + text.width) + 4,
      y: Math.max(molecule.y + molecule.height, text.y + text.height) + 4
    });

    expect(moleculeSelection.objectIds).toEqual([molecule.id]);
    expect(moleculeSelection.objectIds).not.toContain(text.id);
    expect(fullSelection.objectIds).toEqual([molecule.id, text.id]);
  });

  it("uses touched-object hit rules for eraser marquee deletion", () => {
    const withRect = insertNativeArtGraphicObject(
      createPhase4Document("Eraser Marquee Touch"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const rect = withRect.pages[0].objects.find((object): object is GraphicObject =>
      object.type === "graphic" && object.id === withRect.selection.objectIds[0]
    );
    if (!rect) {
      throw new Error("Expected rectangle graphic fixture.");
    }
    const edgeStart = {
      x: rect.x + rect.width - 2,
      y: rect.y + rect.height / 2 - 3
    };
    const edgeEnd = {
      x: rect.x + rect.width + 10,
      y: rect.y + rect.height / 2 + 3
    };

    expect(selectionInSelectionRect(withRect.pages[0].objects, edgeStart, edgeEnd).objectIds).toEqual([]);
    expect(eraserSweepInSelectionRect(withRect.pages[0].objects, edgeStart, edgeEnd)).toEqual({ objectIds: [rect.id], moleculeParts: [] });

    const withText = insertNativeTextObject(createPhase4Document("Eraser Text Touch"), { x: 260, y: 210 }, "touch");
    const text = withText.pages[0].objects.find((object): object is DocumentObject =>
      object.type === "text" && object.text === "touch"
    );
    if (!text) {
      throw new Error("Expected text fixture.");
    }

    expect(eraserSweepInSelectionRect(withText.pages[0].objects, {
      x: text.x + text.width - 1,
      y: text.y + text.height / 2 - 2
    }, {
      x: text.x + text.width + 8,
      y: text.y + text.height / 2 + 2
    }).objectIds).toEqual([text.id]);
  });

  it("erases only the touched bonds of a long chain, not the whole molecule", () => {
    const drawn = applyNativeChainTool(createPhase4Document("Eraser Chain"), { x: 100, y: 300 }, { x: 500, y: 300 });
    const chain = drawn.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!chain || chain.bonds.length < 10) {
      throw new Error("Expected a long native chain fixture.");
    }
    // A small box on the midpoint of a middle bond touches that bond and no atom.
    const bond = chain.bonds[Math.floor(chain.bonds.length / 2)]!;
    const from = chain.atoms.find((atom) => atom.id === bond.fromAtomId)!;
    const to = chain.atoms.find((atom) => atom.id === bond.toAtomId)!;
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };

    const sweep = eraserSweepInSelectionRect(drawn.pages[0].objects, { x: mid.x - 1, y: mid.y - 1 }, { x: mid.x + 1, y: mid.y + 1 });
    expect(sweep.objectIds).toEqual([]);
    expect(sweep.moleculeParts).toEqual([{ objectId: chain.id, kind: "parts", atomIds: [], bondIds: [bond.id] }]);

    const erased = applyEraserSweep(drawn, sweep);
    const after = erased.pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(after?.atoms).toHaveLength(chain.atoms.length);
    expect(after?.bonds).toHaveLength(chain.bonds.length - 1);
    expect(after?.bonds.some((candidate) => candidate.id === bond.id)).toBe(false);
    expect(eraserSweepStatus(sweep)).toBe("Erased 1 bond");
  });

  it("erases only a ring-fusion bond, leaving both rings' other atoms and bonds", () => {
    const seed = insertNativeTemplateMolecule(createPhase4Document("Eraser Fusion"), { x: 300, y: 300 }, "cyclohexane");
    const ring = seed.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!ring) {
      throw new Error("Expected a cyclohexane fixture.");
    }
    const shared = ring.bonds[0]!;
    const fusedDocument = applyNativeRingFuseAtBondTarget(seed, {
      objectId: ring.id,
      kind: "bond",
      bondId: shared.id,
      fromAtomId: shared.fromAtomId,
      toAtomId: shared.toAtomId,
      distanceToPointer: 0
    }, "cyclohexane");
    const fused = fusedDocument.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!fused) {
      throw new Error("Expected a fused bicyclic fixture.");
    }
    // The fusion bond is the one whose two atoms each carry three bonds.
    const degree = (atomId: string) => fused.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
    const fusion = fused.bonds.find((bond) => degree(bond.fromAtomId) === 3 && degree(bond.toAtomId) === 3);
    if (!fusion) {
      throw new Error("Expected a fusion bond.");
    }
    const from = fused.atoms.find((atom) => atom.id === fusion.fromAtomId)!;
    const to = fused.atoms.find((atom) => atom.id === fusion.toAtomId)!;
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };

    const sweep = eraserSweepInSelectionRect(fusedDocument.pages[0].objects, { x: mid.x - 1, y: mid.y - 1 }, { x: mid.x + 1, y: mid.y + 1 });
    expect(sweep.moleculeParts).toEqual([{ objectId: fused.id, kind: "parts", atomIds: [], bondIds: [fusion.id] }]);
    const after = applyEraserSweep(fusedDocument, sweep).pages[0].objects.find((object): object is MoleculeObject => object.id === fused.id);
    expect(after?.atoms).toHaveLength(fused.atoms.length);
    expect(after?.bonds).toHaveLength(fused.bonds.length - 1);
    expect(after?.atoms.map((atom) => atom.element)).toEqual(fused.atoms.map((atom) => atom.element));
  });

  it("erases text lying on a molecule whole, and only the bond under the sweep", () => {
    const drawn = applyNativeChainTool(createPhase4Document("Eraser Text On Chain"), { x: 100, y: 300 }, { x: 500, y: 300 });
    const chain = drawn.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!chain) {
      throw new Error("Expected a chain fixture.");
    }
    const bond = chain.bonds[Math.floor(chain.bonds.length / 2)]!;
    const from = chain.atoms.find((atom) => atom.id === bond.fromAtomId)!;
    const to = chain.atoms.find((atom) => atom.id === bond.toAtomId)!;
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const withText = insertNativeTextObject(drawn, { x: mid.x - 4, y: mid.y - 4 }, "label");
    const text = withText.pages[0].objects.find((object) => object.type === "text");
    if (!text) {
      throw new Error("Expected a text object on the chain.");
    }

    const sweep = eraserSweepInSelectionRect(withText.pages[0].objects, { x: mid.x - 1, y: mid.y - 1 }, { x: mid.x + 1, y: mid.y + 1 });
    expect(sweep.objectIds).toEqual([text.id]);
    expect(sweep.moleculeParts).toEqual([{ objectId: chain.id, kind: "parts", atomIds: [], bondIds: [bond.id] }]);
    const erased = applyEraserSweep(withText, sweep);
    expect(erased.pages[0].objects.some((object) => object.id === text.id)).toBe(false);
    const after = erased.pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(after?.atoms).toHaveLength(chain.atoms.length);
    expect(after?.bonds).toHaveLength(chain.bonds.length - 1);
    expect(eraserSweepStatus(sweep)).toBe("Erased 1 bond, 1 object");
  });

  it("removes a bare end carbon the sweep cuts loose, but keeps a labelled one", () => {
    const drawn = applyNativeChainTool(createPhase4Document("Eraser Orphans"), { x: 100, y: 300 }, { x: 400, y: 300 });
    const chain = drawn.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!chain) {
      throw new Error("Expected a chain fixture.");
    }
    const degree = (atomId: string) => chain.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
    const end = chain.atoms.find((atom) => degree(atom.id) === 1)!;
    const endBond = chain.bonds.find((bond) => bond.fromAtomId === end.id || bond.toAtomId === end.id)!;
    const other = chain.atoms.find((atom) => atom.id === (endBond.fromAtomId === end.id ? endBond.toAtomId : endBond.fromAtomId))!;
    const mid = { x: (end.x + other.x) / 2, y: (end.y + other.y) / 2 };
    const sweepEndBond = (document: typeof drawn) =>
      eraserSweepInSelectionRect(document.pages[0].objects, { x: mid.x - 1, y: mid.y - 1 }, { x: mid.x + 1, y: mid.y + 1 });

    // Bare carbon: the bond and the carbon it leaves stranded both go.
    const bareSweep = sweepEndBond(drawn);
    expect(bareSweep.moleculeParts).toEqual([{ objectId: chain.id, kind: "parts", atomIds: [end.id], bondIds: [endBond.id] }]);
    const bare = applyEraserSweep(drawn, bareSweep).pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(bare?.atoms).toHaveLength(chain.atoms.length - 1);
    expect(bare?.bonds).toHaveLength(chain.bonds.length - 1);

    // Labelled end atom: only the bond goes; the O stays as a fragment the user can see.
    const labelled = applyPatch(drawn, {
      op: "updateObject",
      objectId: chain.id,
      changes: { atoms: chain.atoms.map((atom) => atom.id === end.id ? { ...atom, element: "O" } : atom) }
    });
    const labelledSweep = sweepEndBond(labelled);
    expect(labelledSweep.moleculeParts).toEqual([{ objectId: chain.id, kind: "parts", atomIds: [], bondIds: [endBond.id] }]);
    const kept = applyEraserSweep(labelled, labelledSweep).pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(kept?.atoms).toHaveLength(chain.atoms.length);
    expect(kept?.atoms.find((atom) => atom.id === end.id)?.element).toBe("O");
    expect(kept?.bonds).toHaveLength(chain.bonds.length - 1);
  });

  it("erases an atom inside the sweep together with its bonds", () => {
    const drawn = applyNativeChainTool(createPhase4Document("Eraser Atom Inside"), { x: 100, y: 300 }, { x: 500, y: 300 });
    const chain = drawn.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!chain) {
      throw new Error("Expected a chain fixture.");
    }
    const middle = chain.atoms[Math.floor(chain.atoms.length / 2)]!;
    const incident = chain.bonds.filter((bond) => bond.fromAtomId === middle.id || bond.toAtomId === middle.id).map((bond) => bond.id);
    expect(incident).toHaveLength(2);

    const sweep = eraserSweepInSelectionRect(drawn.pages[0].objects, { x: middle.x - 3, y: middle.y - 3 }, { x: middle.x + 3, y: middle.y + 3 });
    expect(sweep.moleculeParts).toHaveLength(1);
    expect(sweep.moleculeParts[0]!.atomIds).toEqual([middle.id]);
    expect([...sweep.moleculeParts[0]!.bondIds].sort()).toEqual([...incident].sort());
    expect(eraserSweepStatus(sweep)).toBe("Erased 1 atom, 2 bonds");

    const after = applyEraserSweep(drawn, sweep).pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(after?.atoms).toHaveLength(chain.atoms.length - 1);
    expect(after?.bonds).toHaveLength(chain.bonds.length - 2);
    expect(after?.atoms.some((atom) => atom.id === middle.id)).toBe(false);
  });

  it("keeps a wedge, a charge and a ring style on the parts a sweep leaves", () => {
    const seed = insertNativeTemplateMolecule(createPhase4Document("Eraser Keeps Styles"), { x: 300, y: 300 }, "cyclohexane");
    const ring = seed.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!ring) {
      throw new Error("Expected a cyclohexane fixture.");
    }
    const ringKey = ring.bonds.map((bond) => bond.id).sort().join("|");
    // A chain grown off the rightmost ring atom, so the sweep can hit its far end only.
    const anchor = [...ring.atoms].sort((left, right) => right.x - left.x)[0]!;
    const grown = applyNativeChainTool(seed, { x: anchor.x, y: anchor.y }, { x: anchor.x + 200, y: anchor.y }, { objectId: ring.id, atomId: anchor.id });
    const withChain = grown.pages[0].objects.find((object): object is MoleculeObject => object.id === ring.id)!;
    expect(withChain.atoms.length).toBeGreaterThan(ring.atoms.length + 3);
    const firstChainBond = withChain.bonds.find((bond) => !ring.bonds.some((ringBond) => ringBond.id === bond.id) && (bond.fromAtomId === anchor.id || bond.toAtomId === anchor.id))!;
    const chargedAtom = ring.atoms.find((atom) => atom.id !== anchor.id)!;
    const decorated = applyMoleculeRingFillColor(applyPatch(grown, {
      op: "updateObject",
      objectId: ring.id,
      changes: {
        atoms: withChain.atoms.map((atom) => atom.id === chargedAtom.id ? { ...atom, formalCharge: 1 } : atom),
        bonds: withChain.bonds.map((bond) => bond.id === firstChainBond.id ? { ...bond, display: { ...bond.display, bondStyle: "wedge" as const } } : bond)
      }
    }), { objectId: ring.id, kind: "ring", ringKey }, "#1f5fbf");
    const before = decorated.pages[0].objects.find((object): object is MoleculeObject => object.id === ring.id)!;
    expect((before.style.ringStyles as Record<string, Record<string, unknown>>)[ringKey]?.fillColor).toBe("#1f5fbf");

    // Sweep across the chain's last bond, far from the ring, the wedge and the charge.
    const degree = (atomId: string) => before.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
    const tip = before.atoms.filter((atom) => degree(atom.id) === 1).sort((left, right) => right.x - left.x)[0]!;
    const tipBond = before.bonds.find((bond) => bond.fromAtomId === tip.id || bond.toAtomId === tip.id)!;
    const other = before.atoms.find((atom) => atom.id === (tipBond.fromAtomId === tip.id ? tipBond.toAtomId : tipBond.fromAtomId))!;
    const mid = { x: (tip.x + other.x) / 2, y: (tip.y + other.y) / 2 };
    const sweep = eraserSweepInSelectionRect(decorated.pages[0].objects, { x: mid.x - 1, y: mid.y - 1 }, { x: mid.x + 1, y: mid.y + 1 });
    const after = applyEraserSweep(decorated, sweep).pages[0].objects.find((object): object is MoleculeObject => object.id === ring.id)!;

    expect(after.bonds).toHaveLength(before.bonds.length - 1);
    expect(after.bonds.find((bond) => bond.id === firstChainBond.id)?.display?.bondStyle).toBe("wedge");
    expect(after.atoms.find((atom) => atom.id === chargedAtom.id)?.formalCharge).toBe(1);
    expect((after.style.ringStyles as Record<string, Record<string, unknown>>)[ringKey]?.fillColor).toBe("#1f5fbf");
  });

  it("still removes a molecule the eraser marquee encloses completely", () => {
    const drawn = applyNativeChainTool(createPhase4Document("Eraser Enclosed"), { x: 200, y: 300 }, { x: 320, y: 300 });
    const chain = drawn.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!chain) {
      throw new Error("Expected a native chain fixture.");
    }
    const xs = chain.atoms.map((atom) => atom.x);
    const ys = chain.atoms.map((atom) => atom.y);
    const sweep = eraserSweepInSelectionRect(
      drawn.pages[0].objects,
      { x: Math.min(...xs) - 5, y: Math.min(...ys) - 5 },
      { x: Math.max(...xs) + 5, y: Math.max(...ys) + 5 }
    );

    const erased = applyEraserSweep(drawn, sweep);
    expect(erased.pages[0].objects.some((object) => object.id === chain.id)).toBe(false);
  });

  it("erases touched shapes whole and a touched molecule in part within one sweep", () => {
    const withChain = applyNativeChainTool(createPhase4Document("Eraser Mixed"), { x: 100, y: 300 }, { x: 500, y: 300 });
    const chain = withChain.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const withRect = insertNativeArtGraphicObject(withChain, { x: 300, y: 420 }, "tool.art.rect");
    const rect = withRect.pages[0].objects.find((object) => object.type === "graphic");
    if (!chain || !rect) {
      throw new Error("Expected chain and rectangle fixtures.");
    }
    // A thin vertical sweep through the chain's middle that also reaches down into the rectangle.
    const x = rect.x + rect.width / 2;
    const sweep = eraserSweepInSelectionRect(withRect.pages[0].objects, { x: x - 1, y: 280 }, { x: x + 1, y: rect.y + rect.height / 2 });

    expect(sweep.objectIds).toEqual([rect.id]);
    expect(sweep.moleculeParts).toHaveLength(1);
    const erased = applyEraserSweep(withRect, sweep);
    expect(erased.pages[0].objects.some((object) => object.id === rect.id)).toBe(false);
    const after = erased.pages[0].objects.find((object): object is MoleculeObject => object.id === chain.id);
    expect(after).toBeDefined();
    expect(after!.bonds.length).toBeLessThan(chain.bonds.length);
    expect(after!.atoms.length).toBeGreaterThanOrEqual(chain.atoms.length - 1);
  });

  it("keeps a tight marquee over one native atom as a partial native selection", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Marquee"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const atom = molecule?.atoms.find((candidate) => candidate.id === "atom_001");
    if (!molecule || !atom) {
      throw new Error("Expected native molecule atom fixture.");
    }
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: atom.x - 3,
      y: atom.y - 3
    }, {
      x: atom.x + 3,
      y: atom.y + 3
    });

    expect(selection.objectIds).toEqual([]);
    expect(selection.nativeSelection).toEqual(
      expect.objectContaining({
        objectId: molecule.id
      })
    );
    expect(selection.nativeSelection?.kind).not.toBe("molecule");
  });

  it("selects a straight graphic line when the marquee crosses the stroke, not the whole bounds", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Line Marquee"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0];
    const graphic = document.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    if (!objectId || !graphic) {
      throw new Error("Expected line graphic fixture.");
    }
    const rectCenter = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: rectCenter.x - 5,
      y: rectCenter.y - 5
    }, {
      x: rectCenter.x + 5,
      y: rectCenter.y + 5
    });

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("selects a straight graphic line when the lasso crosses the stroke", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Line Lasso"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0];
    const graphic = document.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    if (!objectId || !graphic) {
      throw new Error("Expected line graphic fixture.");
    }
    const strokePoint = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };
    const selection = selectionInSelectionLasso(document.pages[0].objects, [
      { x: strokePoint.x - 9, y: strokePoint.y - 6 },
      { x: strokePoint.x + 8, y: strokePoint.y - 4 },
      { x: strokePoint.x + 7, y: strokePoint.y + 8 },
      { x: strokePoint.x - 8, y: strokePoint.y + 7 }
    ]);

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("selects a rotated graphic line where its projected stroke crosses the marquee", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Rotated Line Marquee"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected line graphic fixture.");
    }
    const graphic = inserted.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    if (!graphic) {
      throw new Error("Expected line graphic fixture.");
    }
    const document = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 90
      }
    });
    const rotatedGraphic = document.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    if (!rotatedGraphic) {
      throw new Error("Expected rotated line graphic fixture.");
    }
    // The visible stroke is rotated about the object center, so the marquee must be placed at the
    // rotated stroke position — matching how hit testing now projects, translates, and rotates.
    const projectedBeforeRotation = projectGraphicObjectPoint(
      rotatedGraphic,
      { x: rotatedGraphic.x + 3, y: rotatedGraphic.y + 3 },
      { coordinateSpace: "page" }
    );
    const rotationRad = (rotatedGraphic.rotation * Math.PI) / 180;
    const rotationCenter = {
      x: rotatedGraphic.x + rotatedGraphic.width / 2,
      y: rotatedGraphic.y + rotatedGraphic.height / 2
    };
    const rotationDx = projectedBeforeRotation.x - rotationCenter.x;
    const rotationDy = projectedBeforeRotation.y - rotationCenter.y;
    const projectedStrokePoint = {
      x: rotationCenter.x + rotationDx * Math.cos(rotationRad) - rotationDy * Math.sin(rotationRad),
      y: rotationCenter.y + rotationDx * Math.sin(rotationRad) + rotationDy * Math.cos(rotationRad)
    };
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: projectedStrokePoint.x - 5,
      y: projectedStrokePoint.y - 5
    }, {
      x: projectedStrokePoint.x + 5,
      y: projectedStrokePoint.y + 5
    });

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("uses rotated art visual bounds for multi-selection transform frames", () => {
    const firstInserted = insertNativeArtGraphicObject(
      createPhase4Document("Rotated Art Group Bounds"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const secondInserted = insertNativeArtGraphicObject(firstInserted, { x: 340, y: 180 }, "tool.art.circle");
    const graphics = secondInserted.pages[0].objects.filter((object): object is GraphicObject =>
      object.type === "graphic"
    );
    if (graphics.length !== 2) {
      throw new Error("Expected two graphic fixtures.");
    }
    const rotated = applyPatch(secondInserted, {
      op: "updateObject",
      objectId: graphics[0].id,
      changes: {
        width: 120,
        height: 30,
        rotation: 45
      }
    });
    const ids = graphics.map((graphic) => graphic.id);
    const rawBounds = selectionBounds(rotated.pages[0].objects, ids);
    const visualBounds = visualSelectionBounds(rotated.pages[0].objects, ids);

    expect(rawBounds).toBeDefined();
    expect(visualBounds).toBeDefined();
    expect(visualBounds!.y).toBeLessThan(rawBounds!.y);
    expect(visualBounds!.height).toBeGreaterThan(rawBounds!.height + 20);
  });

  it("selects a quadratic graphic when the marquee crosses the sampled curve", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Quadratic Marquee"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected line graphic fixture.");
    }
    const graphic = inserted.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    const points = graphic ? nativeGraphicPathEditPoints(graphic) : undefined;
    if (!points) {
      throw new Error("Expected line edit points.");
    }
    const middle = { x: points.middle.x + 12, y: points.middle.y - 34 };
    const document = updateNativeGraphicPathHandle(inserted, objectId, "middle", middle);
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: middle.x - 5,
      y: middle.y - 5
    }, {
      x: middle.x + 5,
      y: middle.y + 5
    });

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("selects a semantic arc graphic when the marquee crosses the sampled arc", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Arc Marquee"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = document.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected arc graphic fixture.");
    }
    const object = document.pages[0].objects.find((candidate) => candidate.id === objectId);
    const points = object?.type === "graphic" ? nativeGraphicPathEditPoints(object) : undefined;
    const middle = points?.middle;
    if (!middle) {
      throw new Error("Expected arc edit points.");
    }
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: middle.x - 5,
      y: middle.y - 5
    }, {
      x: middle.x + 5,
      y: middle.y + 5
    });

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("selects a wavy graphic line when the marquee crosses its sampled stroke", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Wavy Marquee"),
      { x: 220, y: 180 },
      "tool.art.lineWavy"
    );
    const objectId = document.selection.objectIds[0];
    const graphic = document.pages[0].objects.find((object): object is GraphicObject =>
      object.id === objectId && object.type === "graphic"
    );
    if (!objectId || !graphic) {
      throw new Error("Expected wavy graphic fixture.");
    }
    const strokePoint = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };
    const selection = selectionInSelectionRect(document.pages[0].objects, {
      x: strokePoint.x - 5,
      y: strokePoint.y - 5
    }, {
      x: strokePoint.x + 5,
      y: strokePoint.y + 5
    });

    expect(selection.objectIds).toEqual([objectId]);
  });

  it("selects every whole native molecule inside a lasso polygon", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Multi Lasso"), { x: 220, y: 240 });
    const second = insertNativeSingleBondMolecule(first, { x: 320, y: 240 });
    const molecules = second.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const bounds = molecules.reduce(
      (rect, molecule) => ({
        left: Math.min(rect.left, molecule.x),
        top: Math.min(rect.top, molecule.y),
        right: Math.max(rect.right, molecule.x + molecule.width),
        bottom: Math.max(rect.bottom, molecule.y + molecule.height)
      }),
      { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: 0, bottom: 0 }
    );
    const selection = selectionInSelectionPolygon(second.pages[0].objects, [
      { x: bounds.left - 12, y: bounds.top - 12 },
      { x: bounds.right + 12, y: bounds.top - 8 },
      { x: bounds.right + 8, y: bounds.bottom + 12 },
      { x: bounds.left - 8, y: bounds.bottom + 8 }
    ]);

    expect(selection.objectIds).toEqual(molecules.map((molecule) => molecule.id));
    expect(selection.nativeSelection).toBeUndefined();
  });

  it("does not pull adjacent text into a lasso unless the text box is enclosed", () => {
    const withMolecule = insertNativeSingleBondMolecule(createPhase4Document("Lasso Text Guard"), { x: 220, y: 240 });
    const withText = insertNativeTextObject(withMolecule, { x: 264, y: 212 }, "hello");
    const molecule = withText.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const text = withText.pages[0].objects.find((object): object is DocumentObject =>
      object.type === "text" && object.text === "hello"
    );
    if (!molecule || !text) {
      throw new Error("Expected molecule and text fixtures.");
    }
    const moleculeSelection = selectionInSelectionPolygon(withText.pages[0].objects, [
      { x: molecule.x - 8, y: molecule.y - 8 },
      { x: molecule.x + molecule.width + 8, y: molecule.y - 8 },
      { x: molecule.x + molecule.width + 8, y: molecule.y + molecule.height + 8 },
      { x: molecule.x - 8, y: molecule.y + molecule.height + 8 }
    ]);
    const fullSelection = selectionInSelectionPolygon(withText.pages[0].objects, [
      { x: Math.min(molecule.x, text.x) - 8, y: Math.min(molecule.y, text.y) - 8 },
      { x: Math.max(molecule.x + molecule.width, text.x + text.width) + 8, y: Math.min(molecule.y, text.y) - 8 },
      { x: Math.max(molecule.x + molecule.width, text.x + text.width) + 8, y: Math.max(molecule.y + molecule.height, text.y + text.height) + 8 },
      { x: Math.min(molecule.x, text.x) - 8, y: Math.max(molecule.y + molecule.height, text.y + text.height) + 8 }
    ]);

    expect(moleculeSelection.objectIds).toEqual([molecule.id]);
    expect(moleculeSelection.objectIds).not.toContain(text.id);
    expect(fullSelection.objectIds).toEqual([molecule.id, text.id]);
  });

  it("keeps a tight lasso over one native atom as a partial native selection", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Lasso"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const atom = molecule?.atoms.find((candidate) => candidate.id === "atom_001");
    if (!molecule || !atom) {
      throw new Error("Expected native molecule atom fixture.");
    }
    const selection = selectionInSelectionPolygon(document.pages[0].objects, [
      { x: atom.x, y: atom.y - 5 },
      { x: atom.x + 5, y: atom.y },
      { x: atom.x, y: atom.y + 5 },
      { x: atom.x - 5, y: atom.y }
    ]);

    expect(selection.objectIds).toEqual([]);
    expect(selection.nativeSelection).toEqual(
      expect.objectContaining({
        objectId: molecule.id
      })
    );
    expect(selection.nativeSelection?.kind).not.toBe("molecule");
  });

  it("keeps a one-atom lasso partial even when the path ends on a duplicated point", () => {
    // Releasing the pointer without moving appends a point identical to the last
    // recorded one, creating a zero-length polygon edge. pointOnSegment's degenerate
    // case used to test true for EVERY point, so pointInPolygon swallowed the whole
    // page and the lasso grabbed the whole molecule regardless of the drawn path.
    const document = insertNativeSingleBondMolecule(createPhase4Document("Degenerate Lasso Edge"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const atom = molecule?.atoms.find((candidate) => candidate.id === "atom_001");
    if (!molecule || !atom) {
      throw new Error("Expected native molecule atom fixture.");
    }
    const selection = selectionInSelectionPolygon(document.pages[0].objects, [
      { x: atom.x - 5, y: atom.y - 5 },
      { x: atom.x + 5, y: atom.y - 5 },
      { x: atom.x + 5, y: atom.y + 5 },
      { x: atom.x - 5, y: atom.y + 5 },
      { x: atom.x - 5, y: atom.y - 5 },
      { x: atom.x - 5, y: atom.y - 5 }
    ]);

    expect(selection.objectIds).toEqual([]);
    expect(selection.nativeSelection).toMatchObject({
      objectId: molecule.id,
      kind: "parts",
      atomIds: ["atom_001"]
    });
  });

  it("promotes a lasso that encloses every atom to a whole-object selection", () => {
    // A lasso catching all atoms IS a whole-molecule selection: the user drew around
    // the structure, so treat it as a movable/resizable unit. Gating this on the
    // padded object frame (not just atom coverage) made the outcome unpredictable.
    const document = insertNativeSingleBondMolecule(createPhase4Document("Whole Graph Lasso"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected native molecule fixture.");
    }
    const atomXs = molecule.atoms.map((atom) => atom.x);
    const atomYs = molecule.atoms.map((atom) => atom.y);
    const selection = selectionInSelectionPolygon(document.pages[0].objects, [
      { x: Math.min(...atomXs) - 1, y: Math.min(...atomYs) - 4 },
      { x: Math.max(...atomXs) + 1, y: Math.min(...atomYs) - 4 },
      { x: Math.max(...atomXs) + 1, y: Math.max(...atomYs) + 4 },
      { x: Math.min(...atomXs) - 1, y: Math.max(...atomYs) + 4 }
    ]);

    expect(selection.objectIds).toEqual([molecule.id]);
    expect(selection.nativeSelection).toBeUndefined();
  });

  it("toggles discontiguous native molecule atoms and bonds with selection hits", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Shift Part Selection"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected native molecule fixture.");
    }
    const atomHit = {
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const secondAtomHit = {
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    } as const;
    const bondHit = {
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    } as const;

    const first = nativeSelectionWithHitToggled(undefined, molecule.id, atomHit);
    const second = nativeSelectionWithHitToggled(first, molecule.id, secondAtomHit);
    const third = nativeSelectionWithHitToggled(second, molecule.id, bondHit);
    const fourth = nativeSelectionWithHitToggled(third, molecule.id, atomHit);

    expect(first).toEqual({ objectId: molecule.id, kind: "atom", atomId: "atom_001" });
    expect(second).toEqual({
      objectId: molecule.id,
      kind: "parts",
      atomIds: ["atom_001", "atom_002"],
      bondIds: []
    });
    expect(third).toEqual({
      objectId: molecule.id,
      kind: "parts",
      atomIds: ["atom_001", "atom_002"],
      bondIds: ["bond_001"]
    });
    expect(fourth).toEqual({
      objectId: molecule.id,
      kind: "parts",
      atomIds: ["atom_002"],
      bondIds: ["bond_001"]
    });
  });

  it("clears a native molecule part selection when the last hit is toggled off", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Shift Clear Part Selection"), { x: 220, y: 240 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected native molecule fixture.");
    }
    const atomSelection = {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001"
    } as const;
    const atomHit = {
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;

    expect(nativeSelectionWithHitToggled(atomSelection, molecule.id, atomHit)).toBeUndefined();
  });

  it("starts a new native molecule part selection when the toggled hit belongs to another molecule", () => {
    const firstDocument = insertNativeSingleBondMolecule(createPhase4Document("Shift Cross Molecule"), { x: 220, y: 240 });
    const document = insertNativeSingleBondMolecule(firstDocument, { x: 320, y: 240 });
    const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    if (molecules.length < 2) {
      throw new Error("Expected two native molecule fixtures.");
    }
    const previousSelection = {
      objectId: molecules[0].id,
      kind: "atom",
      atomId: "atom_001"
    } as const;
    const bondHit = {
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    } as const;

    expect(nativeSelectionWithHitToggled(previousSelection, molecules[1].id, bondHit)).toEqual({
      objectId: molecules[1].id,
      kind: "bond",
      bondId: "bond_001"
    });
  });

  it("keeps command definitions available without embedding actions in the canvas", () => {
    const document = createPhase4Document();
    const commands = allShellCommands(document);
    const markup = renderToStaticMarkup(
      createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: false })
    );

    expect(new Set(commands.map((command) => command.id)).size).toBe(commands.length);
    expect(commands.some((command) => command.id === "document.open")).toBe(true);
    expect(commands.some((command) => command.id === "document.saveAs")).toBe(true);
    expect(commands.some((command) => command.id === "view.toggle3dDebugger")).toBe(true);
    expect(commands.some((command) => command.id === "view.toggleRulers")).toBe(true);
    expect(commands.some((command) => command.id === "page.setSize.legal")).toBe(true);
    expect(commands.some((command) => command.id === "page.setSize.a4")).toBe(true);
    expect(commands.some((command) => command.id === "page.setSize.a0")).toBe(true);
    expect(commands.some((command) => command.id === "page.setOrientation.landscape")).toBe(true);
    expect(commands.some((command) => command.id === "export.open")).toBe(true);
    expect(commands.some((command) => command.id === "export.pdf")).toBe(false);
    expect(commands.some((command) => command.id === "export.png")).toBe(false);
    expect(commands.some((command) => command.id === "layout.bringForward")).toBe(true);
    expect(commands.some((command) => command.id === "layout.sendBackward")).toBe(true);
    expect(commands.some((command) => command.id === "layout.bringToFront")).toBe(true);
    expect(commands.some((command) => command.id === "layout.sendToBack")).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignLeft")).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignCenter")).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignRight")).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignTop")).toBe(true);
    expect(commands.some((command) => command.id === structureInteractive3dCommandId)).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignMiddle")).toBe(true);
    expect(commands.some((command) => command.id === "layout.alignBottom")).toBe(true);
    expect(commands.some((command) => command.id === "layout.distributeHorizontal")).toBe(true);
    expect(commands.some((command) => command.id === "layout.distributeVertical")).toBe(true);
    expect(commands.some((command) => command.id === "layout.flipHorizontal")).toBe(true);
    expect(commands.some((command) => command.id === "layout.flipVertical")).toBe(true);
    expect(commands.some((command) => command.id === "layout.rotate90")).toBe(true);
    expect(commands.some((command) => command.id === "layout.duplicate")).toBe(true);
    expect(commands.some((command) => command.id === "layout.group")).toBe(true);
    expect(commands.some((command) => command.id === "layout.ungroup")).toBe(true);
    expect(commands.some((command) => command.id === "view.toolset.toggle.core.main")).toBe(true);
    expect(commands.some((command) => command.id === "tool.atom")).toBe(true);
    expect(commands.some((command) => command.id === "tool.art.circle")).toBe(true);
    expect(commands.some((command) => command.id === "atom.setHoveredElement.O")).toBe(true);
    expect(markup).toContain(".chemdraft,.cdx,.cdxml,.xml,.json,chemical/x-cdx,chemical/x-cdxml,application/xml,text/xml,application/json");
    expect(markup).not.toContain("Open Native Document");
    expect(markup).not.toContain("Validate Selected Structure");
  });

  it("keeps every toolbar-eligible app command id schema-valid", () => {
    const commands = [
      ...allShellCommands(createPhase4Document()),
      ...getToolsetCommandSpecs()
    ];

    commands.forEach((command) => {
      expect(
        isValidToolsetCommandId(command.id),
        `${command.id} must satisfy the toolset command-id schema`
      ).toBe(true);
    });
  });

  it("inserts native art objects with selectable color and projected-plane tilt style", () => {
    const document = createPhase4Document("Native Art");
    const created = createNativeArtGraphicObject(document, { x: 140, y: 160 }, "tool.art.rectGloss");

    expect(created).toMatchObject({
      type: "graphic",
      graphicKind: "rect",
      x: 104,
      y: 140,
      width: 72,
      height: 40,
      data: {
        artToolId: "rectGloss"
      },
      style: {
        source: "chemdraft-native-art",
        artToolCommandId: "tool.art.rectGloss",
        fillMode: "gloss",
        strokeColor: "#111111",
        fillColor: "#111111"
      }
    });

    const inserted = insertNativeArtGraphicObject(document, { x: 140, y: 160 }, "tool.art.rectGloss");
    const selectedId = inserted.selection.objectIds[0];
    const graphic = inserted.pages[0].objects.find((object) => object.id === selectedId);
    expect(graphic).toMatchObject({ type: "graphic", graphicKind: "rect" });

    const colored = applyObjectColorToDocumentObjects(inserted, "#1d7f68");
    const coloredGraphic = colored.pages[0].objects.find((object) => object.id === selectedId);
    expect(coloredGraphic?.style).toMatchObject({
      color: "#1d7f68",
      strokeColor: "#1d7f68",
      fillColor: "#1d7f68"
    });

    const tilted = applyDocumentObjectProjectedPlaneTilt(colored, selectedId ?? "", 24, -18);
    const tiltedGraphic = tilted.pages[0].objects.find((object) => object.id === selectedId);
    expect(tiltedGraphic?.style).toMatchObject({
      tiltXDegrees: 24,
      tiltYDegrees: -18
    });

    const outline = insertNativeArtGraphicObject(document, { x: 220, y: 160 }, "tool.art.circle");
    const recoloredOutline = applyObjectColorToDocumentObjects(outline, "#b3261e");
    const outlineId = recoloredOutline.selection.objectIds[0];
    const outlineGraphic = recoloredOutline.pages[0].objects.find((object) => object.id === outlineId);
    expect(outlineGraphic?.style).toMatchObject({
      color: "#b3261e",
      strokeColor: "#b3261e",
      fillColor: "none"
    });
    expect(mainWindowSource).toContain("const applyNativeArtDocumentAtPoint = useCallback");
    expect(mainWindowSource).toContain('const selectToolState = createActiveToolState("tool.select");');
    expect(mainWindowSource).toContain("broadcastToolsetActiveTool(selectToolState.activeCommandId)");
  });

  it("routes desktop exports through native save and file-write helpers", () => {
    expect(mainWindowSource).toContain("async function pickNativeExportPath(");
    expect(mainWindowSource).toContain('if (action.id === "export.open")');
    expect(mainWindowSource).toContain("coordinator.openExport(tabId");
    expect(mainWindowSource).toContain("<ExportForm");
    expect(exportFormSource).toContain("Export as");
    expect(exportFormSource).toContain("Compress PDF");
    expect(exportFormSource).toContain("Include warning metadata");
    expect(exportFormSource).toContain("JPEG quality");
    expect(exportFormSource).toContain("Creation program");
    expect(mainWindowSource).toContain("async function createDialogExportResult(");
    expect(mainWindowSource).toContain("async function writeNativeExportResult(");
    expect(mainWindowSource).toContain("const result = await createDialogExportResult(source, { ...options, busy: false }, false, title)");
    expect(mainWindowSource).toContain("nativePathJoin(lastExportDirectoryRef.current, options.filename)");
    expect(mainWindowSource).toContain("await pickNativeExportTarget(defaultPath, descriptor.menuLabel, descriptor.extensions, dialogCoordinatorRef.current?.exportSessionId(tabId), shortcutPlatform)");
    expect(mainWindowSource).toContain("await writeNativeSavePanelGrant(exportGrantsRef.current, tabId, path, async (target, { createNew }) => {");
    expect(mainWindowSource).toContain("await writeNativeExportResult(target, result, createNew)");
    expect(mainWindowSource).toContain("downloadExportResult(filename, result)");
    expect(mainWindowSource).toContain("rasterizeSvgNative(svgResult.contents, rasterFormat");
    expect(mainWindowSource).toContain("await writeNativeTextFile(path, result.contents, createNew)");
    expect(mainWindowSource).toContain("await writeNativeBinaryFile(path, result.bytes, createNew)");
    expect(mainWindowSource).toContain('if (result.kind === "text")');
    expect(mainWindowSource).toContain("descriptor.menuLabel");
    expect(mainWindowSource).toContain("setStatus(`Command failed: ${message}`)");
    expect(mainWindowSource).toContain('role="status"');
  });

  it("keeps native template dialogs on the fast path", () => {
    expect(mainWindowSource).toContain("prewarmNativeDialogModule()");
    expect(mainWindowSource).toMatch(/tauriDialogModulePromise \?\?= import\("(?:\.\.?\/)+nativeFileDialog"\)/);
    expect(mainWindowSource).toContain("dialogs.prewarmNativeFileDialogs()");
    expect(mainWindowSource).toContain("const { open } = await loadTauriDialogModule();");
    expect(mainWindowSource).toContain("const { save } = await loadTauriDialogModule();");

    const saveDialogIndex = mainWindowSource.indexOf("const path = await pickNativeMoleculeTemplateSavePath(defaultPath);");
    const serializeIndex = mainWindowSource.indexOf("const contents = buildTemplateContents();", saveDialogIndex);
    expect(saveDialogIndex).toBeGreaterThan(-1);
    expect(serializeIndex).toBeGreaterThan(saveDialogIndex);
  });

  it("offers a page-size choice when imported CDXML content overflows the current page", () => {
    expect(mainWindowSource).toContain("recommendImportedPageFit(resolvedOpen.document)");
    expect(mainWindowSource).toContain("<ImportedPageFitPrompt");
    expect(mainWindowSource).toContain("applyImportedPageFitRecommendation(current, pageFitPrompt)");
    expect(mainWindowSource).toContain(`{ id: "keep", label: "Cancel", cancel: true }`);
    expect(mainWindowSource).toContain("Use {recommendedLabel} Page");
  });

  it("also offers the page-size choice when a pasted structure overflows the current page", () => {
    // Paste now uses the shared pre-commit check and the insert's existing undo entry.
    expect(mainWindowSource).toContain("commitWithPageFit(before, proposed");
    expect(mainWindowSource).not.toContain("recommendImportedPageFit(nextDocument)");
  });

  it("passes the pressed key to the global shortcut guard", () => {
    expect(mainWindowSource).toContain("shouldIgnoreShortcutTarget(event.target, event.key)");
  });

  it("builds keyboard shortcuts from command definitions", () => {
    const registry = createDesktopShortcutRegistry(allShellCommands(createPhase4Document()), "macos");

    expect(registry.resolve({ key: "v" })).toBe("tool.select");
    expect(registry.resolve({ key: "r", metaKey: true })).toBe("view.toggleRulers");
    expect(registry.resolve({ key: "r", metaKey: true, shiftKey: true })).toBe("view.toggleCrosshairs");
    expect(registry.resolve({ key: "a", metaKey: true })).toBe("edit.selectAll");
    expect(registry.resolve({ key: "v", metaKey: true })).toBe("clipboard.paste");
    expect(registry.resolve({ key: "m" })).toBe("tool.bond");
    expect(registry.resolve({ key: "b" })).toBeUndefined();
    expect(registry.resolve({ key: "t" })).toBe("tool.text");
    expect(registry.resolve({ key: "e" })).toBe("tool.eraser");
    for (const key of ["1", "2", "3", "k"]) {
      expect(registry.resolve({ key }), key).toBeUndefined();
    }
    expect(registry.resolve({ key: "k", metaKey: true, shiftKey: true })).toBe(structureCleanupCommandId);
    expect(registry.resolve({ key: "+" })).toBe("tool.plus");
    expect(registry.resolve({ key: "-" })).toBe("tool.minus");
    expect(registry.resolve({ key: "g", metaKey: true })).toBeUndefined();
    expect(registry.resolve({ key: "g", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(registry.resolve({ key: "o" })).toBeUndefined();
    expect(registry.resolve({ key: "Backspace" })).toBe("edit.deleteHoveredNativeTarget");
    expect(registry.resolve({ key: "Delete" })).toBe("edit.forwardDeleteHoveredNativeTarget");
    expect(registry.conflicts()).toEqual([]);

    const detachedPaletteRegistry = createDesktopShortcutRegistry(allShellCommands(createPhase4Document()), {
      platform: "macos",
      includeDisabled: true
    });
    expect(detachedPaletteRegistry.resolve({ key: "g", metaKey: true })).toBe("layout.group");
    expect(detachedPaletteRegistry.resolve({ key: "g", metaKey: true, shiftKey: true })).toBe("layout.ungroup");
    expect(detachedPaletteRegistry.conflicts()).toEqual([]);

    let layoutDocument = insertNativeArtGraphicObject(createPhase4Document("Layout Shortcuts"), { x: 120, y: 120 }, "tool.art.rect");
    layoutDocument = insertNativeArtGraphicObject(layoutDocument, { x: 240, y: 160 }, "tool.art.circle");
    layoutDocument = insertNativeArtGraphicObject(layoutDocument, { x: 360, y: 220 }, "tool.art.ellipse");
    const layoutPage = layoutDocument.pages[0];
    const selectedLayoutDocument = selectDocumentObjects(
      layoutDocument,
      layoutPage.id,
      layoutPage.objects.map((object) => object.id)
    );
    const layoutRegistry = createDesktopShortcutRegistry(allShellCommands(selectedLayoutDocument), "macos");

    expect(layoutRegistry.resolve({ key: "l", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignLeft");
    expect(layoutRegistry.resolve({ key: "c", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignCenter");
    expect(layoutRegistry.resolve({ key: "r", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignRight");
    expect(layoutRegistry.resolve({ key: "t", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignTop");
    expect(layoutRegistry.resolve({ key: "m", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignMiddle");
    expect(layoutRegistry.resolve({ key: "b", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.alignBottom");
    expect(layoutRegistry.resolve({ key: "h", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.distributeHorizontal");
    expect(layoutRegistry.resolve({ key: "v", metaKey: true, shiftKey: true, altKey: true })).toBe("layout.distributeVertical");
    expect(layoutRegistry.resolve({ key: "g", metaKey: true })).toBe("layout.group");
    expect(layoutRegistry.resolve({ key: "]", metaKey: true, shiftKey: true })).toBe("layout.bringToFront");
    expect(layoutRegistry.resolve({ key: "]", metaKey: true })).toBe("layout.bringForward");
    expect(layoutRegistry.resolve({ key: "[", metaKey: true })).toBe("layout.sendBackward");
    expect(layoutRegistry.resolve({ key: "[", metaKey: true, shiftKey: true })).toBe("layout.sendToBack");
    expect(layoutRegistry.conflicts()).toEqual([]);

    const groupedLayoutDocument = groupSelectedDocumentObjects(selectedLayoutDocument);
    const groupedRegistry = createDesktopShortcutRegistry(allShellCommands(groupedLayoutDocument), "macos");
    expect(groupedRegistry.resolve({ key: "g", metaKey: true, shiftKey: true })).toBe("layout.ungroup");
    expect(groupedRegistry.conflicts()).toEqual([]);
  });

  it("builds the built-in shortcut set's keys", () => {
    const commands = applyKeybindingSchemeToCommands(allShellCommands(createPhase4Document()));
    const registry = createDesktopShortcutRegistry(commands, "macos");

    // ChemDraw generic tool hotkeys.
    expect(registry.resolve({ key: " " })).toBe("tool.select");
    expect(registry.resolve({ key: "x" })).toBe("tool.bond");
    expect(registry.resolve({ key: "X", shiftKey: true })).toBe("tool.chain");
    expect(registry.resolve({ key: "j" })).toBe("tool.benzene");
    expect(registry.resolve({ key: "t" })).toBe("tool.text");
    expect(registry.resolve({ key: "T", shiftKey: true })).toBe("tool.bracket");
    // E belongs to ChemDraw's arrow tool; ChemDraft's E-for-eraser is released here.
    expect(registry.resolve({ key: "e" })).toBe("tool.reactionArrow");

    // ChemDraft-only defaults are released so ChemDraw hover hotkeys can own the keys.
    expect(registry.resolve({ key: "v" })).toBeUndefined();
    expect(registry.resolve({ key: "l" })).toBeUndefined();
    expect(registry.resolve({ key: "m" })).toBeUndefined();
    expect(registry.resolve({ key: "r" })).toBeUndefined();
    expect(registry.resolve({ key: "c" })).toBeUndefined();
    expect(registry.resolve({ key: "+" })).toBeUndefined();
    expect(registry.resolve({ key: "-" })).toBeUndefined();
    expect(registry.resolve({ key: "k" })).toBeUndefined();

    // Menu chords the set binds.
    expect(registry.resolve({ key: "e", metaKey: true, ctrlKey: true })).toBe("export.open");
    expect(registry.resolve({ key: "e", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(registry.resolve({ key: ">", metaKey: true, shiftKey: true })).toBe("view.zoomIn");
    expect(registry.resolve({ key: "<", metaKey: true, shiftKey: true })).toBe("view.zoomOut");
    expect(registry.resolve({ key: ";", metaKey: true })).toBe("view.toggleRulers");
    expect(registry.resolve({ key: "r", metaKey: true })).toBeUndefined();
    expect(registry.resolve({ key: "x", metaKey: true, altKey: true })).toBe("view.toggleCrosshairs");

    // Standard chords stay put.
    expect(registry.resolve({ key: "a", metaKey: true })).toBe("edit.selectAll");
    expect(registry.resolve({ key: "k", metaKey: true, shiftKey: true })).toBe(structureCleanupCommandId);
    expect(registry.resolve({ key: "d", metaKey: true })).toBe("clipboard.copyAs.cdxml");

    expect(registry.conflicts()).toEqual([]);

    const detachedPaletteRegistry = createDesktopShortcutRegistry(commands, {
      platform: "macos",
      includeDisabled: true
    });
    expect(detachedPaletteRegistry.conflicts()).toEqual([]);

    // ChemDraw's Object menu order chords (front/back on the unshifted chords).
    let layoutDocument = insertNativeArtGraphicObject(createPhase4Document("Layout Shortcuts"), { x: 120, y: 120 }, "tool.art.rect");
    layoutDocument = insertNativeArtGraphicObject(layoutDocument, { x: 240, y: 160 }, "tool.art.circle");
    const layoutPage = layoutDocument.pages[0];
    const selectedLayoutDocument = selectDocumentObjects(
      layoutDocument,
      layoutPage.id,
      layoutPage.objects.map((object) => object.id)
    );
    const layoutRegistry = createDesktopShortcutRegistry(
      applyKeybindingSchemeToCommands(allShellCommands(selectedLayoutDocument)),
      "macos"
    );
    expect(layoutRegistry.resolve({ key: "[", metaKey: true })).toBe("layout.bringToFront");
    expect(layoutRegistry.resolve({ key: "]", metaKey: true })).toBe("layout.sendToBack");
    expect(layoutRegistry.resolve({ key: "[", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(layoutRegistry.resolve({ key: "]", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(layoutRegistry.resolve({ key: "h", metaKey: true, shiftKey: true })).toBe("layout.flipHorizontal");
    expect(layoutRegistry.resolve({ key: "v", metaKey: true, shiftKey: true })).toBe("layout.flipVertical");
    expect(layoutRegistry.conflicts()).toEqual([]);
  });

  it("shows the built-in set's shortcuts in palette tooltips, not the manifest's registry keys", () => {
    // The regression: functional bindings were remapped but tooltips still read the manifest's
    // static shortcut text (V/M/C/L…), because the transformed spec's cleared fields lost the
    // `override ?? base` merges against the manifest-derived base.
    const commands = applyKeybindingSchemeToCommands(allShellCommands(createPhase4Document()));
    const overrides = new Map(commands.map((command) => [command.id, command] as const));
    const items = getToolsetItemGroups("core.main", desktopToolsetRegistry, overrides).flat();
    const tooltipFor = (id: string) => items.find((item) => item.id === id)?.tooltip;

    expect(tooltipFor("tool.select")?.shortcutLabel).toBe("Space");
    expect(tooltipFor("tool.bond")?.shortcutLabel).toBe("X");
    expect(createDesktopShortcutRegistry(commands, "macos").resolve({ key: "X", shiftKey: true })).toBe("tool.chain");
    expect(tooltipFor("tool.text")?.shortcutLabel).toBe("T");
    // Unbound keys show no shortcut at all — not the stale registry key.
    expect(tooltipFor("tool.lasso")?.shortcut).toBeNull();
    expect(tooltipFor("tool.lasso")?.shortcutLabel).toBeNull();
    expect(items.some(item => item.id === "tool.cyclopentane")).toBe(false);
    expect(tooltipFor("tool.benzene")?.shortcutLabel).toBe("J");
  });

  it("lets system clipboard events own copy cut and paste shortcuts", () => {
    expect(shouldLetSystemClipboardHandleCommand("clipboard.copy")).toBe(true);
    expect(shouldLetSystemClipboardHandleCommand("clipboard.cut")).toBe(true);
    expect(shouldLetSystemClipboardHandleCommand("clipboard.paste")).toBe(true);
    expect(shouldLetSystemClipboardHandleCommand("layout.group")).toBe(false);
    expect(mainWindowSource).toContain('window.addEventListener("copy", handleCopy)');
    expect(mainWindowSource).toContain('window.addEventListener("cut", handleCut)');
    expect(mainWindowSource).toContain("writeClipboardDataTransfer(event.clipboardData, "
      + "tableCopy?.items ?? selectionClipboardTextItems(payload))");
  });

  it("has the window publish which build it is running, on load, hot update and focus", () => {
    // The build line in the corner only answers this for whoever is looking at the screen, and the
    // dev server answers a different question (newest source, not what the open window applied).
    const start = mainWindowSource.indexOf("Publish which build this WINDOW is running");
    const end = mainWindowSource.indexOf("const writeSelectionClipboardEvent", start);
    expect(start).toBeGreaterThan(-1);
    const effect = mainWindowSource.slice(start, end);
    expect(effect).toContain("publish(\"load\")");
    expect(effect).toContain("vite:afterUpdate");
    expect(effect).toContain('window.addEventListener("focus", onFocus)');
    // The stamp published is the one the running code holds, not a re-read of anything.
    expect(effect).toContain("buildStamp: CURRENT_BUILD_STAMP");
    expect(effect).toContain("bundleStamp: __BUILD_STAMP__");
    // Both listeners are removed with the effect.
    expect(effect).toContain('window.removeEventListener("focus", onFocus)');
    expect(effect).toContain('hot?.off?.("vite:afterUpdate", onHotUpdate)');
  });

  it("stops Spin 3D and Interactive 3D on a metal instead of returning a made-up shape", () => {
    // MMFF has no parameters outside the organic set and refuses outright; UFF runs on anything and
    // returns coordination geometry that is not worth having (a gold thiolate "converged" with its
    // two Au–S bonds 1.4 and 3.7 Å long). Both commands check before they start, and the check
    // comes BEFORE any conformer work — including reopening a model stored by an earlier build.
    const spinStart = mainWindowSource.indexOf("stage: \"spin.command\"");
    const spinGuard = mainWindowSource.indexOf("nativeMoleculeUnmodeledMetalElements(molecule)", spinStart);
    const spinConformer = mainWindowSource.indexOf("Generating 3D conformer…", spinStart);
    const spinReopen = mainWindowSource.indexOf("const memo = spin3dModelCacheRef.current.get(objectId)", spinStart);
    expect(spinGuard).toBeGreaterThan(-1);
    expect(spinGuard).toBeLessThan(spinReopen);
    expect(spinGuard).toBeLessThan(spinConformer);

    const interactiveStart = mainWindowSource.indexOf("const openInteractive3dWorkspace");
    const interactiveGuard = mainWindowSource.indexOf("nativeMoleculeUnmodeledMetalElements(object)", interactiveStart);
    const interactiveSidecar = mainWindowSource.indexOf("readEngine3dSidecarStatus()", interactiveStart);
    expect(interactiveGuard).toBeGreaterThan(-1);
    expect(interactiveGuard).toBeLessThan(interactiveSidecar);
  });

  it("routes desktop copy and cut through the native pasteboard, not the WebKit DataTransfer", () => {
    // A DataTransfer custom flavor never leaves the webview as that flavor on macOS — WKWebView
    // serializes it into its private, origin-gated com.apple.WebKit.custom-pasteboard-data blob,
    // which a second ChemDraft instance cannot read (and whose bytes must never be treated as
    // text). The desktop runtime must therefore write the selection natively.
    const handlerStart = mainWindowSource.indexOf("const writeSelectionClipboardEvent");
    const handlerEnd = mainWindowSource.indexOf("const handleCopy", handlerStart);
    expect(handlerStart).toBeGreaterThan(-1);
    const handlerSource = mainWindowSource.slice(handlerStart, handlerEnd);
    expect(handlerSource).toContain("if (isDesktopRuntime())");
    expect(handlerSource).toContain("void copySelectionToClipboard(mode)");
    expect(handlerSource.indexOf("isDesktopRuntime()")).toBeLessThan(
      handlerSource.indexOf("writeClipboardDataTransfer")
    );
  });

  it("copies a graphic-only ChemDraft selection with the payload in the private flavor only", () => {
    let document = insertNativeArtGraphicObject(createPhase4Document("Selection Clipboard"), { x: 120, y: 140 }, "tool.art.rect");
    document = insertNativeArtGraphicObject(document, { x: 220, y: 140 }, "tool.art.circle");
    const payload = createSelectionClipboardPayload(document);

    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const items = selectionClipboardTextItems(payload);
    // A graphic-only selection has no human-readable text, so only the private flavor is written —
    // the raw selection JSON is never published as public text/plain.
    expect(items.map((item) => item.type)).toEqual([CHEMDRAFT_SELECTION_CLIPBOARD_TYPE]);
    expect(JSON.parse(items[0].text)).toMatchObject({
      kind: "chemdraft-selection",
      version: 1
    });
  });

  it("publishes human-readable text — not selection JSON — as the public text/plain flavor", () => {
    const document = insertNativeTextObject(createPhase4Document("Text Clipboard"), { x: 120, y: 140 }, "Catalyst A");
    const payload = createSelectionClipboardPayload(document);

    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    expect(selectionClipboardPlainText(payload)).toBe("Catalyst A");

    const items = selectionClipboardTextItems(payload);
    const plain = items.find((item) => item.type === "text/plain");
    expect(plain?.text).toBe("Catalyst A");
    expect(plain?.text).not.toContain("chemdraft-selection");
  });

  it("offsets copied selection pastes and steps repeated pastes", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Offset Selection Clipboard"),
      { x: 120, y: 140 },
      "tool.art.rect"
    );
    const payload = createSelectionClipboardPayload(document);
    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const copyState = initialSelectionClipboardPasteState(payload, "copy");
    const firstPaste = nextSelectionClipboardPastePlacement(payload, copyState, document.pages[0]);
    const secondPaste = nextSelectionClipboardPastePlacement(payload, firstPaste.state, document.pages[0]);

    expect(firstPaste.point).toMatchObject({
      x: payload.bounds.centerX + 24,
      y: payload.bounds.centerY + 24
    });
    expect(secondPaste.point).toMatchObject({
      x: payload.bounds.centerX + 48,
      y: payload.bounds.centerY + 48
    });
  });

  it("centres a paste on the pointer, and steps it only when the pointer has not moved", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Pointer Paste"),
      { x: 120, y: 140 },
      "tool.art.rect"
    );
    const payload = createSelectionClipboardPayload(document);
    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const page = document.pages[0];
    const pointer = { x: 420, y: 360 };
    const firstPaste = nextSelectionClipboardPastePlacement(
      payload,
      initialSelectionClipboardPasteState(payload, "copy"),
      page,
      pointer
    );
    expect(firstPaste.point).toMatchObject(pointer);

    // Pasting again without moving the mouse must not bury the second copy exactly on the first.
    const secondPaste = nextSelectionClipboardPastePlacement(payload, firstPaste.state, page, pointer);
    expect(secondPaste.point).not.toMatchObject(pointer);

    // Move the pointer and the paste follows it again, with no leftover offset.
    const movedPointer = { x: 200, y: 240 };
    const thirdPaste = nextSelectionClipboardPastePlacement(payload, secondPaste.state, page, movedPointer);
    expect(thirdPaste.point).toMatchObject(movedPointer);
  });

  it("keeps a paste aimed at the page edge on the page", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Edge Pointer Paste"),
      { x: 120, y: 140 },
      "tool.art.rect"
    );
    const payload = createSelectionClipboardPayload(document);
    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const page = document.pages[0];
    const paste = nextSelectionClipboardPastePlacement(
      payload,
      initialSelectionClipboardPasteState(payload, "copy"),
      page,
      { x: page.width - 1, y: page.height - 1 }
    );

    expect(paste.point.x + payload.bounds.width / 2).toBeLessThanOrEqual(page.width);
    expect(paste.point.y + payload.bounds.height / 2).toBeLessThanOrEqual(page.height);
  });

  it("keeps the first cut paste at the source point, then offsets repeated pastes", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Cut Selection Clipboard"),
      { x: 160, y: 180 },
      "tool.art.rect"
    );
    const payload = createSelectionClipboardPayload(document);
    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const cutState = initialSelectionClipboardPasteState(payload, "cut");
    const firstPaste = nextSelectionClipboardPastePlacement(payload, cutState, document.pages[0]);
    const secondPaste = nextSelectionClipboardPastePlacement(payload, firstPaste.state, document.pages[0]);

    expect(firstPaste.point).toMatchObject({
      x: payload.bounds.centerX,
      y: payload.bounds.centerY
    });
    expect(secondPaste.point).toMatchObject({
      x: payload.bounds.centerX + 24,
      y: payload.bounds.centerY + 24
    });
  });

  it("flips the selection paste offset when the normal offset would leave the page", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Edge Offset Selection Clipboard"),
      { x: 120, y: 140 },
      "tool.art.rect"
    );
    const payload = createSelectionClipboardPayload(document);
    if (!payload) {
      throw new Error("Expected selected object clipboard payload.");
    }

    const page = document.pages[0];
    const edgePayload = {
      ...payload,
      bounds: {
        ...payload.bounds,
        centerX: page.width - payload.bounds.width / 2 - 2,
        centerY: page.height - payload.bounds.height / 2 - 2
      }
    };
    const paste = nextSelectionClipboardPastePlacement(
      edgePayload,
      initialSelectionClipboardPasteState(edgePayload, "copy"),
      page
    );

    expect(paste.point.x).toBeLessThan(edgePayload.bounds.centerX);
    expect(paste.point.y).toBeLessThan(edgePayload.bounds.centerY);
  });

  it("only exposes undo and redo shortcuts when document history can move", () => {
    const document = createPhase4Document();
    const disabledRegistry = createDesktopShortcutRegistry(createQuickActions(document, undefined), "macos");
    const enabledRegistry = createDesktopShortcutRegistry(
      createQuickActions(document, undefined, { canUndo: true, canRedo: true }),
      "macos"
    );

    expect(disabledRegistry.resolve({ key: "z", metaKey: true })).toBeUndefined();
    expect(disabledRegistry.resolve({ key: "z", metaKey: true, shiftKey: true })).toBeUndefined();
    expect(enabledRegistry.resolve({ key: "z", metaKey: true })).toBe("edit.undo");
    expect(enabledRegistry.resolve({ key: "z", metaKey: true, shiftKey: true })).toBe("edit.redo");
    expect(enabledRegistry.conflicts()).toEqual([]);
  });

  it("binds Ctrl+Y to redo off macOS, where the native Redo item sends it", () => {
    const document = createPhase4Document();
    const quickActions = createQuickActions(document, undefined, { canUndo: true, canRedo: true });
    const windowsRegistry = createDesktopShortcutRegistry(quickActions, "windows");
    const linuxRegistry = createDesktopShortcutRegistry(quickActions, "linux");
    const macRegistry = createDesktopShortcutRegistry(quickActions, "macos");
    const disabledRegistry = createDesktopShortcutRegistry(createQuickActions(document, undefined), "windows");

    expect(windowsRegistry.resolve({ key: "y", ctrlKey: true })).toBe("edit.redo");
    expect(windowsRegistry.resolve({ key: "z", ctrlKey: true, shiftKey: true })).toBe("edit.redo");
    expect(linuxRegistry.resolve({ key: "y", ctrlKey: true })).toBe("edit.redo");
    expect(macRegistry.resolve({ key: "y", metaKey: true })).toBeUndefined();
    expect(disabledRegistry.resolve({ key: "y", ctrlKey: true })).toBeUndefined();
    expect(windowsRegistry.conflicts()).toEqual([]);
  });

  it("defines View menu commands for optional canvas scaffolding", () => {
    expect(viewActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "view.toggleRulers", title: "Toggle Rulers" }),
        expect.objectContaining({ id: "view.toggle3dDebugger", title: "Toggle 3D Debugger" }),
        expect.objectContaining({ id: "view.toggleCrosshairs", title: "Toggle Crosshairs" })
      ])
    );
  });

  it("defines command-backed hovered atom element actions without global shortcut conflicts", () => {
    expect(atomElementActions.map((command) => command.id)).toEqual([
      "atom.setHoveredElement.H",
      "atom.setHoveredElement.B",
      "atom.setHoveredElement.C",
      "atom.setHoveredElement.N",
      "atom.setHoveredElement.O",
      "atom.setHoveredElement.F",
      "atom.setHoveredElement.P",
      "atom.setHoveredElement.S",
      "atom.setHoveredElement.I",
      "atom.setHoveredElement.Cl",
      "atom.setHoveredElement.Br",
      "atom.setHoveredElement.Li",
      "atom.setHoveredElement.Si"
    ]);
    expect(atomElementActions.every((command) => command.shortcut === undefined)).toBe(true);
  });

  it("keeps nickname command ids stable while encoding the unknown label safely", () => {
    expect(atomNicknameLabelActions.map((command) => command.id)).toEqual([
      "atom.setHoveredLabel.D",
      "atom.setHoveredLabel.Et",
      "atom.setHoveredLabel.CO2Me",
      "atom.setHoveredLabel.CF3",
      "atom.setHoveredLabel.Cbz",
      "atom.setHoveredLabel.Me",
      "atom.setHoveredLabel.MgBr",
      "atom.setHoveredLabel.NO2",
      "atom.setHoveredLabel.OMe",
      "atom.setHoveredLabel.Ph",
      "atom.setHoveredLabel.Fmoc",
      "atom.setHoveredLabel.R",
      "atom.setHoveredLabel.X",
      "atom.setHoveredLabel.Boc",
      "atom.setHoveredLabel.N3",
      "atom.setHoveredLabel.unknown"
    ]);
    expect(atomNicknameLabelActions.at(-1)).toMatchObject({
      title: "Label Hovered Atom: ?",
      description: "Set the hovered native atom's label to ?"
    });
  });

  it("defines command-backed hovered atom growth and charge actions", () => {
    expect(editActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "atom.addSingleBondToHoveredAtom", shortcut: "1" }),
      expect.objectContaining({ id: "bond.setHoveredBondOrder.single" }),
      expect.objectContaining({ id: "bond.setHoveredBondOrder.double", shortcut: "2" }),
      expect.objectContaining({ id: "bond.setHoveredBondOrder.triple", shortcut: "3" }),
      expect.objectContaining({ id: "atom.addCarbonylToHoveredAtom", shortcut: "K" }),
      expect.objectContaining({ id: "atom.addPositiveChargeToHoveredAtom" }),
      expect.objectContaining({ id: "atom.addNegativeChargeToHoveredAtom" })
    ]));
    expect(editActions.find((command) => command.id === "bond.setHoveredBondOrder.single")?.shortcut).toBeUndefined();
    expect(editActions.find((command) => command.id === "atom.addPositiveChargeToHoveredAtom")?.shortcut).toBeUndefined();
    expect(editActions.find((command) => command.id === "atom.addNegativeChargeToHoveredAtom")?.shortcut).toBeUndefined();
  });

  it("resolves context-sensitive hovered atom and bond number keys before global shortcuts", () => {
    const atomTarget = {
      objectId: "mol_001",
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const bondTarget = {
      objectId: "mol_001",
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    } as const;

    expect(hoveredNativeTargetShortcutCommand(atomTarget, "1")).toBe("atom.addSingleBondToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "1")).toBe("bond.setHoveredBondOrder.single");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "2")).toBe("bond.setHoveredBondOrder.double");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "3")).toBe("bond.setHoveredBondOrder.triple");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "w")).toBe("bond.setHoveredBondDisplay.wedge");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "W")).toBe("bond.setHoveredBondDisplay.hashed");
    // Over an atom, w is nitrogen in the built-in set.
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "w")).toBe("atom.setHoveredElement.N");
    expect(hoveredNativeTargetShortcutCommand(undefined, "w")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "e")).toBeUndefined();
    // The retired preset's k/K carbonyl keys are gone; 2 adds the carbonyl.
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "k")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "K")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "c")).toBe("atom.setHoveredElement.C");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "t")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "c")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "2")).toBe("atom.addCarbonylToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "3")).toBe("atom.attachRingToHoveredAtom.benzene");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "4")).toBe("atom.sproutStereoBondAtHoveredAtom.wedge");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "5")).toBe("atom.sproutStereoBondAtHoveredAtom.hashed");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "6")).toBe("atom.attachRingToHoveredAtom.cyclohexane");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "7")).toBe("atom.attachRingToHoveredAtom.cyclopentane");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "8")).toBe("atom.sproutMethylideneAtHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "9")).toBe("atom.sproutGemDimethylAtHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "0")).toBe("atom.addCyclicBondToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "4")).toBe("bond.fuseRingAtHoveredBond.cyclobutane");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "6")).toBe("bond.fuseRingAtHoveredBond.cyclohexane");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "8")).toBe("bond.fuseRingAtHoveredBond.cyclooctane");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "9")).toBe("bond.fuseRingAtHoveredBond.chairCyclohexaneA");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "0")).toBe("bond.fuseRingAtHoveredBond.chairCyclohexaneB");

    const document = insertNativeSingleBondMolecule(createPhase4Document("Selected Bond Shortcut"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected molecule fixture.");
    }
    expect(activeNativeTargetShortcutCommand(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001"
    }, undefined, "1")).toBe("bond.setHoveredBondOrder.single");
  });

  it("resolves the built-in hover hotkeys case-sensitively", () => {
    const atomTarget = {
      objectId: "mol_001",
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const bondTarget = {
      objectId: "mol_001",
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    } as const;

    // Atom hotkeys: elements are case-sensitive (b→Br vs B→boron, c→C vs C→Cl).
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "c")).toBe("atom.setHoveredElement.C");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "C")).toBe("atom.setHoveredElement.Cl");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "l")).toBe("atom.setHoveredElement.Cl");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "b")).toBe("atom.setHoveredElement.Br");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "B")).toBe("atom.setHoveredElement.B");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "L")).toBe("atom.setHoveredElement.Li");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "S")).toBe("atom.setHoveredElement.Si");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "w")).toBe("atom.setHoveredElement.N");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "q")).toBe("atom.setHoveredElement.O");
    // Carbonyl sits on "2" over an atom; "k" (ChemDraw: sulfonyl, unsupported) does nothing.
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "1")).toBe("atom.addSingleBondToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "2")).toBe("atom.addCarbonylToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "k")).toBeUndefined();
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "K")).toBeUndefined();
    // The numeric sprout row and its "a" aliases.
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "3")).toBe("atom.attachRingToHoveredAtom.benzene");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "a")).toBe("atom.attachRingToHoveredAtom.benzene");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "6")).toBe("atom.attachRingToHoveredAtom.cyclohexane");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "0")).toBe("atom.addCyclicBondToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "5")).toBe("bond.fuseRingAtHoveredBond.cyclopentane");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "a")).toBe("bond.fuseRingAtHoveredBond.benzene");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "0")).toBe("bond.fuseRingAtHoveredBond.chairCyclohexaneB");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "+")).toBe("atom.addPositiveChargeToHoveredAtom");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "-")).toBe("atom.addNegativeChargeToHoveredAtom");

    // Bond hotkeys: orders plus display styles.
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "1")).toBe("bond.setHoveredBondOrder.single");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "2")).toBe("bond.setHoveredBondOrder.double");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "3")).toBe("bond.setHoveredBondOrder.triple");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "w")).toBe("bond.setHoveredBondDisplay.wedge");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "h")).toBe("bond.setHoveredBondDisplay.hashed");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "H")).toBe("bond.setHoveredBondDisplay.hashed");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "b")).toBe("bond.setHoveredBondDisplay.bold");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "d")).toBe("bond.setHoveredBondDisplay.dashed");
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "c")).toBeUndefined();
    // MainWindow's canvas hover path has no jsdom layout harness, so pin both user-facing outcomes
    // through the same source-wiring assertions used by the other hover-hotkey status tests.
    expect(mainWindowSource).toContain('setStatus("Dashed (dative) display needs a single bond")');
    expect(mainWindowSource).toContain('"Set hovered bond to dashed (dative): no covalent valence on either atom"');

    // Nickname labels: verbatim text labels on the hovered atom, case-sensitive like the
    // element keys. `e` over an atom is Et — the arrow tool only gets `e` with nothing hovered.
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "e")).toBe("atom.setHoveredLabel.Et");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "E")).toBe("atom.setHoveredLabel.CO2Me");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "m")).toBe("atom.setHoveredLabel.Me");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "O")).toBe("atom.setHoveredLabel.OMe");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "P")).toBe("atom.setHoveredLabel.Ph");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "y")).toBe("atom.setHoveredLabel.Boc");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "x")).toBe("atom.setHoveredLabel.X");
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "Z")).toBe("atom.setHoveredLabel.N3");
    const unknownLabelCommandId = hoveredNativeTargetShortcutCommand(atomTarget, "!");
    expect(unknownLabelCommandId).toBe("atom.setHoveredLabel.unknown");

    // The registered handler consumes the reverse lookup instead of treating the schema-safe
    // command token as label text, so the atom still receives the visible question mark.
    expect(mainWindowSource).toContain("const label = nicknameLabelByCommandId.get(action.id);");
    expect(mainWindowSource).toContain("setHoveredNativeAtomLabel(label);");
    const unknownLabel = unknownLabelCommandId
      ? nicknameLabelByCommandId.get(unknownLabelCommandId)
      : undefined;
    expect(unknownLabel).toBe("?");
    const seeded = insertNativeSingleBondMolecule(
      createPhase4Document("Unknown Nickname Shortcut"),
      { x: 200, y: 220 }
    );
    const seededMolecule = seeded.pages[0].objects.find(
      (object): object is MoleculeObject => object.type === "molecule"
    );
    if (!seededMolecule || !unknownLabel) {
      throw new Error("Expected a native molecule and unknown nickname mapping.");
    }
    const labeled = applyNativeAtomElementTarget(seeded, {
      objectId: seededMolecule.id,
      kind: "atom",
      atomId: seededMolecule.atoms[0].id,
      distanceToPointer: 0
    }, unknownLabel);
    const labeledMolecule = labeled.pages[0].objects.find(
      (object): object is MoleculeObject => object.id === seededMolecule.id && object.type === "molecule"
    );
    expect(labeledMolecule?.atoms[0].element).toBe("?");
    // A→Ac stays unmapped: "Ac" normalizes to actinium (the abbreviation/element collision).
    expect(hoveredNativeTargetShortcutCommand(atomTarget, "A")).toBeUndefined();
    // Nicknames are atom-only; over a bond, `e` falls through (to the arrow tool binding).
    expect(hoveredNativeTargetShortcutCommand(bondTarget, "e")).toBeUndefined();

    // No hovered target → hover hotkeys stay inert (matches ChemDraw's hotspot requirement).
    expect(hoveredNativeTargetShortcutCommand(undefined, "c")).toBeUndefined();
    expect(defaultHoverHotkeyCommand("atom", "toString")).toBeUndefined();
  });

  it("sends every committed document through the one commit funnel, which records label bond sides", () => {
    // The five commit paths (initial document, open, label-editor keystroke, edit, history commit)
    // all normalize through normalizeCommittedDocument, so a paste, template, plugin patch, agent
    // command or merge cannot leave a cyano label unrecorded for a later rotation to re-read. Its
    // behaviour is tested in abbreviationChemistry.test.ts; this guards the wiring. The sixth call
    // is the flush (documentForFlush), which writes the document as an open label edit's close
    // would leave it. History snapshots strip live drafts before a seventh normalization;
    // restoring each document tab normalizes it through the same funnel once more.
    // Modeless Page Size, arrangement spacing and Insert Table also commit into inactive tab histories
    // through this funnel; each must normalize the document it installs.
    // Assistant pushes/amendments share prepareDocumentCommit with ordinary edits, so they
    // record label bond sides while retaining one request entry, including in inactive tabs.
    // The atom-problem fix path also normalizes commits into inactive tabs.
    // Inactive-tab spacing keeps its original direct normalization; insertion tab commits
    // share preparation, and plugin/proposal preflight also normalizes before checking fit.
    // The conditions editor also commits to its original tab while it is inactive.
    // A molecule-part drag (commitNativePartDrag) normalizes its result; commitDocumentHistoryFrom
    // then normalizes it again, idempotently. The funnel also runs the commit-time chemistry guard
    // (commitChemistryGuard.ts) on every commit. owner ruling 2026-11-21: charge always follows, so
    // a part drag carries its marks, is labelled plain "Move" and preserves chemistry (1.2.2 named a
    // charge-aware label with chargeAssociationUndoLabel and declared CHEMISTRY_EDIT).
    // prepareDocumentCommit, given the document an edit started from, first carries marks of moved
    // atoms, then clears marks on new bonds for structure edits, before normalizing, unless the
    // commit's policy rebuilt atoms under new ids (a structure-editor save, review fix P1).
    expect(mainWindowSource.match(/normalizeCommittedDocument\(/g)).toHaveLength(15);
    expect(mainWindowSource).toContain(
      "const committed = normalizeCommittedDocument(result.document);\n    if (!commitDocumentHistoryFrom(drag.startDocument, committed, \"Move\", undefined, preserveChemistry(\"move\"))) return;"
    );
    const prepareDocumentCommitSource = mainWindowSource.slice(
      mainWindowSource.indexOf("const prepareDocumentCommit = useCallback("),
      mainWindowSource.indexOf("const pageFitPendingRef =")
    );
    expect(prepareDocumentCommitSource).toMatch(
      /const normalized = normalizeCommittedDocument\(before \? committedMarksOfEdit\(before, nextDocument, chemistry\) : nextDocument\);\s*const present = assertFinalDocument\?\.\(normalized\) \?\? normalized;/
    );
    expect(mainWindowSource).toContain(
      "return clearElectronMarksOfNewBondsForCommit(before, carryElectronMarksWithMovedAtoms(before, next, chemistry), chemistry);"
    );
    expect(prepareDocumentCommitSource).toContain("return present;");
    // A structure-editor (Ketcher) save may change only the molecule it edited, and its marks are
    // not carried by id (it reuses atom ids by index).
    expect(mainWindowSource).toContain(
      "commitDocumentChangeWithPageFit(applied.document, undefined, undefined, undefined, structureEditorChemistry(result.object.id));");
    const commitDocumentHistorySource = mainWindowSource.slice(
      mainWindowSource.indexOf("const commitDocumentHistoryFrom ="),
      mainWindowSource.indexOf("const commitInsertionHistoryWithPageFit =")
    );
    expect(commitDocumentHistorySource).toContain("const verified = assertFinalDocument ? prepareDocumentCommit(nextDocument, undoLabel, assertFinalDocument, startDocument, chemistry) : undefined;");
    expect(commitDocumentHistorySource).toContain("const present = verified ?? prepareDocumentCommit(nextDocument, undoLabel, undefined, startDocument, chemistry);");
    const commitDocumentChangeSource = mainWindowSource.slice(
      mainWindowSource.indexOf("const commitDocumentChange ="),
      mainWindowSource.indexOf("const commitDocumentChangeWithPageFit =")
    );
    // The Undo label may be a function (before, after) => string, so both guarded and unguarded
    // paths go through one local `prepare` helper that still calls prepareDocumentCommit.
    expect(commitDocumentChangeSource).toContain("return prepareDocumentCommit(next, undoLabel, assertFinalDocument, before, chemistry);");
    expect(commitDocumentChangeSource).toContain("const present = prepareDocumentCommit(next, undefined, assertFinalDocument, before, chemistry);");
    expect(commitDocumentChangeSource).toContain("const present = reusablePresent ?? prepare(currentHistory.present, nextDocument);");
    const finalGuardIndex = commitDocumentChangeSource.indexOf("guardedPresent = prepare(current, next);");
    expect(finalGuardIndex).toBeGreaterThan(-1);
    expect(finalGuardIndex).toBeLessThan(commitDocumentChangeSource.indexOf("checkpointTextEditBeforeCommitRef.current()"));
    const assistantHistorySource = mainWindowSource.slice(
      mainWindowSource.indexOf("const assistantHistoryPort ="),
      mainWindowSource.indexOf("const assistantTransactions =")
    );
    expect(assistantHistorySource).toContain("const present = prepareDocumentCommit(document, label, assertFinalDocument);");
    expect(assistantHistorySource).toContain("const present = labelled(after, label, recheckedGuard(tabId, base, assertFinalDocument));");
    expect(assistantHistorySource.match(/const present = labelled\(after, label, recheckedGuard\(tabId, base, assertFinalDocument\)\);/g)).toHaveLength(2);
    expect(assistantHistorySource.match(/const present = labelled\(after, label, recheckedGuard\(tabId, base, guard\)\);/g)).toHaveLength(1);
    expect(assistantHistorySource).not.toContain("labelled(after, label, assertFinalDocument)");
    expect(mainWindowSource).not.toContain("reconcileNativeChargeMarks(");
    // A cancelled label edit, or one that ends on its starting text, puts back the record it
    // started with, not the drawing's side: at the keystroke that brings it back, at the close,
    // and in every flush taken while it is open.
    expect(mainWindowSource).toContain("initialLabelBondSide: atom.labelBondSide");
    expect(mainWindowSource).toContain("labelBondSide: state.initialLabelBondSide");
    expect(mainWindowSource).toContain("applyNativeAtomLabelDraft(current,");
    expect(mainWindowSource).toContain("finishNativeAtomLabelEdit(baseline,");
    expect(mainWindowSource).toContain("const clean = stripped === current ? current : normalizeCommittedDocument(stripped);");
    expect(mainWindowSource).toContain("normalizeCommittedDocument(finishedAtomLabelDraft(current, edit).document)");
    const sessionFlushSource = mainWindowSource.slice(
      mainWindowSource.indexOf("const writeDocumentSessionNow ="),
      mainWindowSource.indexOf("const lockCommittedQuit =")
    );
    expect(sessionFlushSource).toMatch(
      /const flushed = committedDraft\?\.tabId === activeDocumentTabIdRef\.current\s*\? committedDraft\.document : documentForFlush\(reportAutosaveDroppedDraft\);/
    );
    expect(sessionFlushSource).toContain("const tabDocument = draft?.document ?? (tab.id === activeDocumentTabIdRef.current ? flushed : snapshot.history.present);");
    expect(sessionFlushSource).toContain("createDocumentSessionSource(tabDocument)");
    const quitDraftSource = mainWindowSource.slice(
      mainWindowSource.indexOf("const lockCommittedQuit ="),
      mainWindowSource.indexOf("const writeQuitSession =")
    );
    expect(quitDraftSource).toContain("const document = documentForFlush(");
    expect(quitDraftSource).toContain("committedQuitDraftRef.current = { tabId, document, dirty, warning };");
    expect(mainWindowSource).toContain("const savedDocument = active ? documentForFlush() : savingDocument;");
    expect(mainWindowSource).toContain("createDocumentFileSave(savedDocument, finalPath)");
    expect(mainWindowSource).toContain("tabId === activeDocumentTabIdRef.current ? documentForFlush() : documentTabSnapshotsRef.current.get(tabId)?.history.present");
    expect(mainWindowSource).toContain("createDialogExportResult(source, { ...options, busy: false }, false, title)");
    expect(mainWindowSource).not.toMatch(/createNativeSavePayload\(documentRef\.current\)/);
  });

  it("keeps the hovered atom live across charge-hotkey commits, so repeated presses stack", () => {
    // Regression: the charge-hotkey commit used to CLEAR the hover target, and hover was only
    // re-derived on the next pointermove — so a second "+" over a stationary, unselected atom
    // announced "No hovered atom for positive charge" while the pointer was visibly on the atom.
    // The commit now re-derives the hover from the last canvas pointer position through the same
    // derivation pointermove uses (mainWindowSource assertion), and this exercises that exact
    // chain: derive hover → commit → re-derive on the committed document → press again.
    // (A full MainWindow hover simulation is impractical here — jsdom has no layout, and the
    // hover path is driven by window pointermove listeners over the rendered page.)
    expect(mainWindowSource).toContain("rederiveNativeCanvasHoverRef.current(nextDocument)");

    const document = insertNativeSingleBondMolecule(createPhase4Document("Charge Hotkey Stacking"), { x: 300, y: 300 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected molecule fixture.");
    }
    const atom = molecule.atoms[0];
    const hoverAtAtom = (source: ChemDraftDocument) =>
      nativeMoleculeCanvasHoverTarget(source, { x: atom.x, y: atom.y });

    const firstTarget = hoverAtAtom(document);
    expect(firstTarget).toMatchObject({ objectId: molecule.id, kind: "atom", atomId: atom.id });

    const once = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, 1, firstTarget!));

    // The re-derived hover on the committed document must resolve the SAME atom: the charge mark
    // placed beside it is not a molecule object and never shadows it.
    const secondTarget = hoverAtAtom(once);
    expect(secondTarget).toMatchObject({ objectId: molecule.id, kind: "atom", atomId: atom.id });

    // …so the second press stacks onto the same mark instead of dying on a cleared hover.
    const twice = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(once, 1, secondTarget!));
    const marks = twice.pages[0].objects.filter((object) =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ charge: 2 });
  });

  it("perceives stereo through the perception spelling, so an abbreviation never reads as a carbon", () => {
    // Both MainWindow perception sites (the flatten reference and the pre-spin center scan) must
    // use the same molfile flatten's read-back uses; the plain export writer turns "Ph" into "*",
    // which OpenChemLib reads as carbon. Covered functionally in ocl-adapter; this guards the wiring.
    // Both sites also collect the spelling's warnings (a guessed tautomer, say) instead of dropping them.
    expect(mainWindowSource).toContain("stereoPerceptionMolfile(flattenTarget, warnings)");
    expect(mainWindowSource).toContain("stereoPerceptionMolfile(molecule, warnings)");
  });

  it("keeps the charge-hotkey format cap without a valence-refusal status", () => {
    // The representation cap still has its own message; valence no longer vetoes charge edits.
    expect(mainWindowSource).toContain("nativeChargeStackRefusal(currentDocument, markSpec, target)");
    expect(mainWindowSource).toContain("Charge is already at the ±");
    expect(mainWindowSource).not.toContain("cannot carry ${noun} at its current valence");
  });

  it("names the stacked magnitude in the charge status noun", () => {
    // The spec carries only the ±1 increment; given the mark's stacked total, the status names
    // it ("Placed positive charge 2+ on hovered atom"), matching the numeral the mark draws.
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: 1 })).toBe("positive charge");
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: -1 })).toBe("negative charge");
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: 1 }, 2)).toBe("positive charge 2+");
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: -1 }, -3)).toBe("negative charge 3-");
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: 1, radical: true }, 2)).toBe("radical cation 2+");
    expect(electronMarkSpecStatusNoun({ kind: "charge", charge: 1, chargeStyle: "plain" })).toBe("positive charge");
    expect(electronMarkSpecStatusNoun({ kind: "radical-dot" })).toBe("radical electron");
    expect(electronMarkSpecStatusNoun({ kind: "lone-pair" })).toBe("lone pair");
  });

  it("routes copy-as SMILES/MOL fidelity warnings to the status bar", () => {
    // The copy writers collect lossy-conversion notes into an optional out-channel; the MainWindow
    // call sites pass it and the confirmation carries the warnings, so a dative bond flattened by
    // SMILES/V2000 (or a label copied as a dummy atom) is never a silent success.
    expect(mainWindowSource).toContain("await copyAsSmiles(current, warnings)");
    expect(mainWindowSource).toContain('copyAsMolfile(current, "v3000", warnings)');
    expect(mainWindowSource).toContain('copyAsMolfile(current, "v2000", warnings)');
    expect(mainWindowSource).toContain("`Copied ${label} to clipboard${warningSuffix}`");
  });

  it("reports placeholder validation without claiming dummy-atom properties replaced the drawing", () => {
    expect(nativePlaceholderAtomStatus([])).toBeUndefined();
    expect(nativePlaceholderAtomStatus(["CF3"])).toBe(
      '1 placeholder atom ([*] for "CF3"); formula and properties kept from the drawing'
    );
    expect(mainWindowSource).toContain("nativeMoleculeUnspellableLabels(molecule)");
    expect(mainWindowSource).toContain("`Validated with ${placeholderNote}`");
    expect(mainWindowSource).toContain("`${formatAnalysisRunStatus(run)}${placeholderNote ? `; ${placeholderNote}` : \"\"}`");
  });

  it("defines minimal command-backed page-size and orientation controls", () => {
    expect(pageSizeActions.map((command) => command.id)).toEqual([
      "page.setSize.letter",
      "page.setSize.legal",
      "page.setSize.a4",
      "page.setSize.a3",
      "page.setSize.a2",
      "page.setSize.a1",
      "page.setSize.a0",
      "page.setSize.a5"
    ]);
    expect(pageOrientationActions.map((command) => command.id)).toEqual([
      "page.setOrientation.portrait",
      "page.setOrientation.landscape"
    ]);
  });

  it("exposes a custom page-size command and wires it to the custom-size dialog", () => {
    const commands = allShellCommands(createPhase4Document());
    expect(commands.some((command) => command.id === "page.setSizeCustom")).toBe(true);
    // The command opens the dialog, which applies a custom size via the workflow helper.
    expect(mainWindowSource).toContain("register(pageCustomSizeAction");
    expect(mainWindowSource).toContain("openCustomPageSizeDialog()");
    expect(mainWindowSource).toContain("setDocumentCustomPageSize(current, size)");
    expect(mainWindowSource).toContain("<PageSizeForm");
    expect(mainWindowSource).toContain("coordinator.openPageSize");
  });

  it("ships only live customize-toolbar commands", () => {
    // The Customize Toolbars dialog and the in-place Main-toolbar editor own reset/create/clone
    // through layoutStateEdits; the standalone view.toolset.* redirect commands are retired
    // (docs/shipped/README.md, Toolbar Wiring and Honesty).
    expect(toolbarCustomizationActions.map((command) => command.id).sort()).toEqual([
      "view.customizeMainToolbar",
      "view.customizeToolbars"
    ]);
    toolbarCustomizationActions.forEach((command) => {
      expect(command.enabled).toBe(true);
    });
  });

  it("defines command-backed text toolbar actions", () => {
    expect(textToolbarActions.map((command) => command.id)).toEqual(
      expect.arrayContaining([
        "text.font.system",
        "text.size.12",
        "text.size.20",
        "text.color.black",
        "text.align.left",
        "text.bold",
        "text.script.subscript",
        "text.script.superscript"
      ])
    );
    expect(getToolsetCommandGroups("core.text").flat().map((command) => command.id)).toEqual(["tool.text"]);
  });

  it("supports preset and custom text color commands", () => {
    expect(normalizeHexColor("#abc")).toBe("#aabbcc");
    expect(textStylePatchForCommand("text.color.magenta")).toEqual({ color: "#9b287b" });
    expect(textStylePatchForCommand(textCustomColorCommandId("#A0B1C2"))).toEqual({ color: "#a0b1c2" });
    expect(appCss).toContain(".toolbar-color-swatch:hover,\n.toolbar-color-swatch.active");
    expect(appCss).toContain("background: var(--swatch-color);");
  });

  it("keeps object color commands explicit and separate from text style patches", () => {
    expect(objectStyleActions.map((command) => command.id)).toEqual(
      expect.arrayContaining([
        "object.color.black",
        "object.color.green",
        "object.color.magenta",
        "object.gradient.addStop",
        "object.gradient.deleteStop",
        "object.gradient.reverseStops",
        "object.gradient.rotateStops"
      ])
    );
    expect(objectColorForCommand("object.color.green")).toBe("#1d7f68");
    expect(objectColorForCommand(objectCustomColorCommandId("#A0B1C2"))).toBe("#a0b1c2");
    expect(objectGradientStopColorForCommand(objectGradientStopColorCommandId(2, "#A0B1C2"))).toEqual({
      stopIndex: 2,
      color: "#a0b1c2"
    });
    expect(objectGradientStopOpacityForCommand(objectGradientStopOpacityCommandId(2, 0.42))).toEqual({
      stopIndex: 2,
      opacity: 0.42
    });
    expect(objectGradientStopOffsetForCommand(objectGradientStopOffsetCommandId(2, 0.37))).toEqual({
      stopIndex: 2,
      offset: 0.37
    });
    expect(objectGradientDeleteStopIndexForCommand(objectGradientDeleteStopCommandId(2))).toBe(2);
    expect(textStylePatchForCommand("object.color.green")).toBeUndefined();
    expect(allShellCommands(createPhase4Document()).some((command) => command.id === "object.color.green")).toBe(true);
    expect(allShellCommands(createPhase4Document()).some((command) => command.id === "object.gradient.addStop")).toBe(true);
    expect(allShellCommands(createPhase4Document()).some((command) => command.id === "object.gradient.deleteStop")).toBe(true);
    expect(allShellCommands(createPhase4Document()).some((command) => command.id === "object.gradient.reverseStops")).toBe(true);
    expect(allShellCommands(createPhase4Document()).some((command) => command.id === "object.gradient.rotateStops")).toBe(true);
    expect(mainWindowSource).toContain("const currentToolbarObjectColor = useMemo");
    expect(mainWindowSource).toContain("currentObjectColor: currentToolbarObjectColor");
    expect(mainWindowSource).not.toContain("currentObjectColor: currentToolbarTextStyle.color");
    expect(mainWindowSource).toContain("const objectStyleObjectIds = currentDocument.selection.objectIds.filter");
    expect(mainWindowSource).toContain("findDocumentObject(currentDocument, objectId)?.type !== \"text\"");
    expect(mainWindowSource).toContain("const objectStyleTarget = toolbarStyleTarget");
    expect(mainWindowSource).toContain("objectIds: objectStyleObjectIds");
    expect(mainWindowSource).not.toContain("textRange: activeTextObject?.type === \"text\"");
  });

  it("renders mutually exclusive text toolbar active states from current style", () => {
    const markup = renderToStaticMarkup(
      createElement(ToolPalette, {
        itemGroups: widgetOnlyItemGroups("core.main"),
        mode: "floating",
        orientation: "horizontal",
        onInvoke: () => undefined,
        widgetState: {
          currentTextStyle: {
            ...DefaultNativeTextStyle,
            color: "#1f5fbf",
            textAlign: "right"
          },
          currentTextScript: "superscript",
          onInvoke: () => undefined
        }
      })
    );

    expect(buttonMarkupForCommand(markup, "text.color.blue")).toContain("active");
    expect(buttonMarkupForCommand(markup, "text.color.green")).not.toContain("active");
    expect(buttonMarkupForCommand(markup, "text.align.right")).toContain("active");
    expect(buttonMarkupForCommand(markup, "text.align.left")).not.toContain("active");
    expect(buttonMarkupForCommand(markup, "text.script.superscript")).toContain("active");
    expect(buttonMarkupForCommand(markup, "text.script.subscript")).not.toContain("active");
  });

  it("converts picker colors across RGB, CMYK, and HEX", () => {
    expect(hexToRgbColor("#1d7f68")).toEqual({ r: 29, g: 127, b: 104 });
    expect(rgbToHexColor({ r: 29, g: 127, b: 104 })).toBe("#1d7f68");
    expect(rgbToCmykColor({ r: 255, g: 0, b: 0 })).toEqual({ c: 0, m: 100, y: 100, k: 0 });
    expect(cmykToRgbColor({ c: 0, m: 100, y: 100, k: 0 })).toEqual({ r: 255, g: 0, b: 0 });
  });

  it("keeps unsupported chemistry tools disabled while native single bond is enabled", () => {
    const enabledToolIds = new Set([
      "tool.select",
      "tool.lasso",
      "tool.eraser",
      "tool.text",
      "tool.bond",
      "tool.doubleBond",
      "tool.tripleBond",
      "tool.wedgeBond",
      "tool.hashedBond",
      "tool.dashedBond",
      "tool.boldBond",
      "tool.cyclopentane",
      "tool.cyclohexane",
      "tool.benzene",
      "tool.chairCyclohexaneA",
      "tool.chairCyclohexaneB",
      "tool.lasso",
      "tool.eraser",
      structureCleanupCommandId,
      structureSpin3dCommandId,
      structureInteractive3dCommandId,
      structureCleanup3dCommandId,
      "tool.charge",
      "tool.plus",
      "tool.minus",
      "tool.plusPlain",
      "tool.minusPlain",
      "tool.radicalCation",
      "tool.radicalAnion",
      "tool.radical",
      "tool.lonePair",
      "tool.dagger",
      "tool.symbol",
      "tool.symbol.degree",
      "tool.symbol.plusMinus",
      "tool.symbol.angstrom",
      "tool.symbol.delta",
      "tool.symbol.centerDot",
      "tool.symbol.prime",
      "tool.settings",
      "style.color",
      "tool.art.rect",
      "tool.art.reactionArrow",
      "tool.art.resonanceArrow",
      "tool.art.equilibriumArrow",
      "tool.art.retroArrow",
      "tool.lobe",
      "tool.shadedLobe",
      "tool.pOrbital",
      "tool.sOrbital",
      "tool.bracket",
      "tool.squareBracket",
      "tool.roundBracket",
      "tool.chain",
      "style.formulaText",
      "layout.bringToFront",
      "layout.bringForward",
      "layout.sendBackward",
      "layout.sendToBack",
      "layout.flipHorizontal",
      "layout.flipVertical",
      "layout.rotate90",
      "layout.duplicate",
      "layout.group",
      "layout.ungroup"
    ]);
    const disabledTools = paletteGroups.flat().filter((command) => !enabledToolIds.has(command.id));

    for (const id of ["tool.bond", "tool.doubleBond"]) {
      expect(paletteGroups.flat().find((command) => command.id === id)).toMatchObject({ enabled: true });
    }
    // Triple remains enabled in the bond dropdown, without a standalone default cell.
    expect(allPaletteCommands().find((command) => command.id === "tool.tripleBond")).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === "tool.tripleBond")).toBeUndefined();
    expect(paletteGroups.flat().find((command) => command.id === "tool.text")).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === structureCleanupCommandId)).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === structureCleanup3dCommandId)).toMatchObject({
      enabled: true
    });
    // The charge symbols live behind one dropdown button; the individual tools surface as
    // submenu-backed commands rather than top-level palette cells.
    expect(paletteGroups.flat().find((command) => command.id === "tool.charge")).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === "tool.symbol")).toMatchObject({
      enabled: true,
      icon: "text"
    });
    const paletteCommandIds = new Set(allPaletteCommands().map((command) => command.id));
    ["tool.plus", "tool.minus", "tool.plusPlain", "tool.minusPlain", "tool.radicalCation",
      "tool.radicalAnion", "tool.radical", "tool.lonePair"].forEach((commandId) => {
      expect(paletteCommandIds.has(commandId)).toBe(true);
    });
    expect(paletteGroups.flat().find((command) => command.id === "tool.wedgeBond")).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === "tool.benzene")).toMatchObject({ enabled: true });
    expect(paletteGroups.flat().find((command) => command.id === "tool.eraser")).toMatchObject({ enabled: true });
    // Whatever the allowlist misses must be exactly the declared transitional stubs, plus the live
    // selection-dependent layout commands (disabled here because nothing is selected) — nothing
    // else in shipped palettes may render disabled.
    const disabledStubIds = new Set(
      disabledTools.map((command) => command.id).filter((id) => !/^layout\./.test(id))
    );
    expect(disabledStubIds).toEqual(new Set(TRANSITIONAL_STUB_COMMAND_IDS));
    expect(disabledTools.every((command) => command.enabled === false)).toBe(true);
  });

  it("keeps palette buttons backed by command ids", () => {
    // The desktop build (a Tauri global, as other renders here use) keeps every palette button and
    // title, Interactive 3D included, while its sidecar status is pending (a static render never
    // runs the effect that reads it).
    const tauriGlobal = globalThis as { __TAURI_INTERNALS__?: unknown };
    tauriGlobal.__TAURI_INTERNALS__ = {};
    const desktopMarkup = (() => {
      try {
        return renderToStaticMarkup(createElement(PaletteWindow));
      } finally {
        delete tauriGlobal.__TAURI_INTERNALS__;
      }
    })();
    expect(paletteGroups.flat().some((command) => command.id === structureInteractive3dCommandId)).toBe(true);
    for (const command of paletteGroups.flat()) {
      expect(desktopMarkup).toContain(`data-command-id="${command.id}"`);
      expect(desktopMarkup).toContain(command.title);
    }

    const markup = renderToStaticMarkup(createElement(PaletteWindow));
    // paletteGroups is the shipped registry. The palette leaves out the commands this session
    // cannot provide (AGENTS.md §10): this test host has no desktop bridge, so, like the browser
    // build, it has no 3D sidecar and omits Interactive 3D. commands.test.ts ("Interactive 3D
    // availability") covers the desktop build with a runnable sidecar keeping it.
    const unavailable = sessionUnavailableCommandIds(undefined);
    expect(unavailable).toEqual(new Set([structureInteractive3dCommandId]));

    for (const command of paletteGroups.flat()) {
      if (unavailable.has(command.id)) {
        expect(markup).not.toContain(`data-command-id="${command.id}"`);
        continue;
      }
      expect(markup).toContain(`data-command-id="${command.id}"`);
      expect(markup).toContain(command.title);
    }
  });

  it("marks only the current drawing tool as active", () => {
    const markup = renderToStaticMarkup(
      createElement(ToolPalette, {
        groups: getToolsetCommandGroups("core.main"),
        activeTool: "tool.text",
        orientation: "horizontal",
        onInvoke: () => undefined
      })
    );

    expect(buttonMarkupForCommand(markup, "tool.text")).toContain('data-active="true"');
    expect(buttonMarkupForCommand(markup, "tool.text")).toContain('aria-pressed="true"');
    expect(buttonMarkupForCommand(markup, "tool.select")).not.toContain('data-active="true"');
    expect(buttonMarkupForCommand(markup, "tool.select")).not.toContain('aria-pressed="true"');
    expect(buttonMarkupForCommand(markup, "tool.wedgeBond")).not.toContain('data-active="true"');
  });

  it("merges live layout command state into the main toolbar distribute buttons", () => {
    const document = createPhase4Document("Main Toolbar Distribute");
    const pageId = document.pages[0].id;
    const objects: DocumentObject[] = [
      { id: "main_toolbar_a", type: "text", x: 120, y: 180, width: 40, height: 24, rotation: 0, style: {}, text: "A", spans: [] },
      { id: "main_toolbar_b", type: "text", x: 260, y: 210, width: 40, height: 24, rotation: 0, style: {}, text: "B", spans: [] },
      { id: "main_toolbar_c", type: "text", x: 440, y: 190, width: 40, height: 24, rotation: 0, style: {}, text: "C", spans: [] }
    ];
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: objects.map((object) => object.id) }
    ]);
    const overrides = new Map(createLayerActions(selected).map((command) => [command.id, command] as const));
    const markup = renderToStaticMarkup(
      createElement(ToolPalette, {
        groups: getToolsetCommandGroups("core.main", desktopToolsetRegistry, overrides),
        currentDistributeMode: "spacing",
        orientation: "horizontal",
        onInvoke: () => undefined
      })
    );

    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).not.toContain("disabled");
    expect(buttonMarkupForCommand(markup, "layout.distributeVertical")).not.toContain("disabled");
    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).toContain('data-distribute-mode="spacing"');
    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).toContain("Distribute Horizontally: equal gaps");
    expect(toolPaletteSource).toContain("toolbar-distribute-menu");
    expect(toolPaletteSource).toContain("distributeModeCommandIds.spacing");
  });

  it("wraps projected-plane tilt after 360 pixels of drag", () => {
    const start = { x: 0, y: -20 };

    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 0, y: -380 }))).toBe(0);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 0, y: -390 }))).toBe(10);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 0, y: 340 }))).toBe(0);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 0, y: 350 }))).toBe(10);
  });

  it("uses the placement click point as the rotation origin for fresh bonds and templates", () => {
    const start = { x: 120, y: 160 };

    expect(nativePlacementRotationDegrees(start, { x: 160, y: 160 })).toBe(0);
    expect(nativePlacementRotationDegrees(start, { x: 120, y: 200 })).toBe(90);
    expect(nativePlacementRotationDegrees(start, { x: 80, y: 160 })).toBe(180);
    expect(nativePlacementRotationDegrees(start, { x: 120, y: 120 })).toBe(-90);
    expect(nativePlacementRotationDegrees(start, start)).toBe(0);
  });

  it("normalizes the rotate drag readout to a readable 0-360 degree value", () => {
    expect(rotationReadoutDegrees(0)).toBe(0);
    expect(rotationReadoutDegrees(12.4)).toBe(12);
    expect(rotationReadoutDegrees(359.6)).toBe(360);
    expect(rotationReadoutDegrees(360)).toBe(360);
    expect(rotationReadoutDegrees(721)).toBe(1);
    expect(rotationReadoutDegrees(-1)).toBe(359);
    expect(rotationReadoutDegrees(-360)).toBe(360);
  });

  it("adds rotate drag readouts to the object's starting rotation", () => {
    expect(cumulativeRotationReadoutDegrees(90, 45)).toBe(135);
    expect(cumulativeRotationReadoutDegrees(350, 25)).toBe(15);
    expect(cumulativeRotationReadoutDegrees(200, -60)).toBe(140);
  });

  it("parses manual rotation entries and resolves absolute Z targets", () => {
    expect(parseRotationInputDegrees(" 42.5 ")).toBe(42.5);
    expect(parseRotationInputDegrees("")).toBeUndefined();
    expect(parseRotationInputDegrees("x")).toBeUndefined();
    expect(rotationInputDraftDegrees(45.1234)).toBe("45.123");
    expect(rotationInputHomeDraftDegrees("z")).toEqual({ draftZDegrees: "0" });
    expect(rotationInputHomeDraftDegrees("xy")).toEqual({ draftXDegrees: "0", draftYDegrees: "0" });
    expect(manualRotationDeltaDegrees(350, 10)).toBe(20);
    expect(manualRotationDeltaDegrees(10, 350)).toBe(-20);
    expect(manualRotationDeltaDegrees(0, 360)).toBe(0);
  });

  it("maps projected-plane 3D rotate drags to a wrapping full-turn tilt readout", () => {
    const start = { x: 80, y: 100 };

    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 80, y: 100 }))).toBe(0);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 80, y: 30 }))).toBe(70);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 80, y: -120 }))).toBe(220);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 80, y: 320 }))).toBe(220);
    expect(projectedPlaneTiltReadoutDegrees(projectedPlaneTiltRadiansFromDrag(start, { x: 80, y: -320 }))).toBe(60);
  });

  it("maps projected-plane 3D rotate diagonal drags to X and Y tilt", () => {
    const start = { x: 80, y: 100 };
    const diagonal = projectedPlaneTiltVectorFromDrag(start, { x: 150, y: 30 });
    const wrapped = projectedPlaneTiltVectorFromDrag(start, { x: 500, y: -300 });

    expect(projectedPlaneTiltReadoutDegrees(diagonal.xRad)).toBe(70);
    expect(projectedPlaneTiltReadoutDegrees(diagonal.yRad)).toBe(70);
    expect(projectedPlaneTiltReadoutLabel(diagonal.xRad, diagonal.yRad)).toBe("X 70° / Y 70°");
    expect(projectedPlaneTiltReadoutDegrees(wrapped.xRad)).toBe(40);
    expect(projectedPlaneTiltReadoutDegrees(wrapped.yRad)).toBe(60);
    expect(projectedPlaneTiltReadoutLabel(wrapped.xRad, wrapped.yRad)).toBe("X 40° / Y 60°");
  });

  it("maps native art X/Y rotate drags to the same wrapping full-turn tilt range as molecules", () => {
    const start = { x: 80, y: 100 };
    const diagonal = documentObjectProjectedPlaneTiltVectorFromDrag(start, { x: 150, y: 30 });
    const moleculeDiagonal = projectedPlaneTiltVectorFromDrag(start, { x: 150, y: 30 });
    const beyondSixty = documentObjectProjectedPlaneTiltVectorFromDrag(start, { x: 170, y: 10 });
    const wrapped = documentObjectProjectedPlaneTiltVectorFromDrag(start, { x: 500, y: -300 });

    expect(diagonal).toEqual(moleculeDiagonal);
    expect(projectedPlaneTiltReadoutLabel(diagonal.xRad, diagonal.yRad)).toBe("X 70° / Y 70°");
    expect(projectedPlaneTiltReadoutLabel(beyondSixty.xRad, beyondSixty.yRad)).toBe("X 90° / Y 90°");
    expect(projectedPlaneTiltReadoutLabel(wrapped.xRad, wrapped.yRad)).toBe("X 40° / Y 60°");
  });

  it("keeps projected-plane 3D rotate handle scoped to X/Y tilt", () => {
    expect(projectedPlaneTiltReadoutLabel(0, 0)).toBe("0°");
    expect(projectedPlaneTiltReadoutLabel(Math.PI / 6, -Math.PI / 4)).toBe("X 30° / Y -45°");
    expect(mainWindowSource).not.toContain("projectedPlaneZRotationDegreesFromDrag");
    expect(mainWindowSource).not.toContain("rawRotationDegrees");
    expect(mainWindowSource).not.toContain("full-turn tilt limit");
  });

  it("wires manual rotation entry to Z and X/Y rotation handles", () => {
    expect(mainWindowSource).toContain("data-rotation-input-popover=\"true\"");
    expect(mainWindowSource).toContain("data-rotation-input-kind={input.kind}");
    expect(mainWindowSource).toContain("onDoubleClick={handleRotateDoubleClick}");
    expect(mainWindowSource).toContain("onDoubleClick={handleProjectedPlaneTiltDoubleClick}");
    expect(mainWindowSource).toContain("onRotationInputChange: handleRotationInputChange,");
    expect(mainWindowSource).toContain("onRotationInputHome: handleRotationInputHome,");
    expect(mainWindowSource).toContain("onRotationInputKeep: handleRotationInputKeep,");
    expect(mainWindowSource).toContain("aria-label={input.kind === \"z\" ? \"Set Z rotation to 0 degrees\" : \"Set X/Y rotation to 0 degrees\"}");
    expect(mainWindowSource).toContain("title={input.kind === \"z\" ? \"Set Z rotation to 0 degrees\" : \"Set X/Y rotation to 0 degrees\"}");
    expect(mainWindowSource).toContain('rotationInputHomeDraftDegrees("z")');
    expect(mainWindowSource).toContain('draftXDegrees: "0", draftYDegrees: "0"');
    expect(mainWindowSource).toContain("aria-label=\"Z rotation degrees\"");
    expect(mainWindowSource).toContain("aria-label=\"X rotation degrees\"");
    expect(mainWindowSource).toContain("aria-label=\"Y rotation degrees\"");
    expect(mainWindowSource).not.toContain("ApplyRotationInputIcon");
    expect(mainWindowSource).not.toContain("Apply X Y rotation");
    expect(mainWindowSource).not.toContain("Apply Z rotation");
  });

  it("threads Spin 3D placement through modeled typed rotation while preserving legacy X/Y tilt", () => {
    const typedRotationSource = mainWindowSource.slice(
      mainWindowSource.indexOf("const rotationInputDocumentFromDraft ="),
      mainWindowSource.indexOf("const handleRotationInputChange =")
    );
    // The typed flatten uses the shared placement computed from the starting orientation and
    // runs the stereo read-back guard before persisting a new projection.
    expect(typedRotationSource).toContain("const { placement } = spinPlacementFor(object, coords3d, model.orientation);");
    expect(typedRotationSource).toMatch(
      /const options = spin3dFlattenStereoOptions\(input\.startDocument,\s*input\.objectId,\s*warnings\);\s*const outcome = flattenSpunMolecule\(\s*input\.startDocument,\s*input\.objectId,\s*coords3d,\s*quatToViewMatrix\(nextQuat\),\s*{\s*placement,\s*\.\.\.options\s*}\s*\)/
    );
    expect(mainWindowSource).toContain("modeledRotationEntry ? 0");
    expect(typedRotationSource).toMatch(/quatFromAxisAngle\(SPIN_AXIS_Z,\s*-deltaDegrees \* Math\.PI \/ 180\)/);
    expect(typedRotationSource).toMatch(/attachSpin3dModelFromConformer\(nextDocument,\s*input\.objectId/);
    expect(typedRotationSource).toMatch(/tiltNativeMoleculeProjectedPlane\(\s*input\.startDocument,\s*input\.objectId/);
    expect(typedRotationSource).toMatch(/applyDocumentObjectProjectedPlaneTilt\(\s*input\.startDocument,\s*input\.objectId/);
  });

  it("keeps a flatten's own writer warnings but drops the expected per-commit perspective-cleanup note", () => {
    // flattenWarningMessages is what every 3D-rotation commit path folds into its reported status.
    // "perspective-cleanup" fires on every committed flatten (packages/chem-core/src/perspective.ts),
    // so it must never reach the user as if it were a caveat about THIS rotation, while a genuine
    // writer warning (an abbreviation, a dative bond, an unresolved aromatic system) must survive.
    const warnings: FlattenWarning[] = [
      { code: "perspective-cleanup", message: "Perspective depiction — projected geometry may need cleanup." },
      {
        code: "stored-structure-lossy",
        message: "Atom label \"Ph\" is not an element symbol; written as a dummy atom (*) — the label's group is not represented in the molfile."
      }
    ];
    expect(flattenWarningMessages(warnings)).toEqual([
      "Atom label \"Ph\" is not an element symbol; written as a dummy atom (*) — the label's group is not represented in the molfile."
    ]);
    expect(flattenWarningMessages([])).toEqual([]);
  });

  it("surfaces flattenSpunMolecule's own writer warnings, not just the stereo-option ones, in every 3D-rotation commit status", () => {
    // Regression: commitProjectedPlaneTilt (modeled X/Y drag) and rotationInputDocumentFromDraft
    // (typed X/Y rotation) used to build their committed status from ONLY whatever
    // spin3dFlattenStereoOptions pushed into `warnings`, silently dropping the flatten's own
    // guarded/outcome.warnings — so a lossy rewrite of the stored structure reported nothing but
    // "3D rotation applied". Both commit sites must now fold flattenWarningMessages(...) of the
    // flatten's own result into that same `warnings` array before the status is built.
    expect(mainWindowSource).toContain("warnings.push(...flattenWarningMessages(guarded.warnings));");
    expect(mainWindowSource).toContain("warnings.push(...flattenWarningMessages(outcome.warnings));");
    // The Z-rotate drag and typed Z-rotation paths deliberately never call flattenSpunMolecule
    // (§5.27: an in-plane Z rotation reuses the existing 2D atom rotation), so they have no such
    // gap to close — only the X/Y (tilt) paths need this fold-in.
  });

  it("gates the browser agent bridge behind explicit QA flags", () => {
    expect(mainWindowSource).toContain("window[AGENT_BRIDGE_GLOBAL_NAME] = installedBridge");
    expect(mainWindowSource).toContain('params.get("agentBridge") === "1"');
    expect(mainWindowSource).toContain('window.localStorage.getItem("chemdraft.agentBridge") === "enabled"');
    expect(mainWindowSource).toContain("openDocumentContents(payload.contents, payload.displayName, payload.path)");
    expect(mainWindowSource).toContain("agentBridgeDocumentPayloadFromHash");
    expect(mainWindowSource).toContain('params.get("openDocumentText")');
    expect(mainWindowSource).toContain('params.get("openDocumentBase64")');
    expect(mainWindowSource).toContain("window.atob(encoded)");
    expect(mainWindowSource).toContain("document: currentDocument");
    expect(mainWindowSource).toContain("objectTypes: candidate.objects.reduce");
    expect(mainWindowSource).toContain('window.addEventListener("hashchange", openPayloadFromHash)');
    expect(mainWindowSource).toContain('window.removeEventListener("hashchange", openPayloadFromHash)');
  });

  it("gates the art transform QA helper to local browser QA surfaces", () => {
    expect(mainWindowSource).toContain("ArtTransformQaLayer");
    expect(mainWindowSource).toContain("shouldEnableArtTransformQaLayer");
    expect(mainWindowSource).toContain("ArtStyleQaLayer");
    expect(mainWindowSource).toContain("shouldEnableArtStyleQaLayer");
    expect(mainWindowSource).toContain("artStyleQaStressDocument");
    expect(mainWindowSource).toContain('params.get("artQa") === "1"');
    expect(mainWindowSource).toContain('params.get("artStyleQa") === "1"');
    expect(mainWindowSource).toContain('params.get("agentBridge") === "1"');
    expect(mainWindowSource).toContain('data-art-transform-qa-layer="true"');
    expect(mainWindowSource).toContain('data-art-transform-qa-action="scene"');
    expect(mainWindowSource).toContain('data-art-style-qa-panel="true"');
    expect(mainWindowSource).toContain('data-art-style-qa-action="stress"');
    expect(appCss).toContain(".art-transform-qa-overlay");
    expect(appCss).toContain(".art-transform-qa-panel");
    expect(appCss).toContain(".art-style-qa-panel");
  });

  it("keeps transform handle double-clicks out of whole-molecule selection promotion", () => {
    expect(mainWindowSource).toContain("if (object.type === \"molecule\" && doublePress)");
    expect(mainWindowSource).not.toContain("tryWholeMoleculeDoublePress");
    expect(mainWindowSource).not.toContain("Sharing this through every entry point");
    expect(mainWindowSource).toContain("isTransformHandleSecondPress");
    expect(mainWindowSource).toContain("lastTransformHandlePressRef");
    expect(mainWindowSource).toContain("openObjectRotateInput(objectId);");
    expect(mainWindowSource).toContain("openProjectedPlaneTiltInput(objectId);");
    expect(mainWindowSource).toContain("openObjectResizeInput(objectId, corner);");
    expect(mainWindowSource.match(/const selectedDocument = selectedFragmentTarget/g)?.length).toBe(3);
  });

  it("keeps double-click numeric entry whole-molecule only for transform handles", () => {
    expect(mainWindowSource).toContain("Double-click entry is available for whole molecules only");
    expect(mainWindowSource).not.toContain("fragmentRotationDegreesRef");
    expect(mainWindowSource).not.toContain("rememberedFragmentRotationDegrees");
    expect(mainWindowSource).not.toContain("rememberFragmentRotationDegrees");
  });

  it("centers the paired Z and X/Y rotation handles over the selection box", () => {
    expect(mainWindowSource).toContain('data-has-tilt3d={canProjectedPlaneTilt ? "true" : undefined}');
    expect(appCss).toContain('.object-transform-frame[data-has-tilt3d="true"] .object-rotate-handle');
    expect(appCss).toContain("left: calc(50% - 17px);");
    expect(appCss).toContain("left: calc(50% + 17px);");
    expect(appCss).not.toContain("left: calc(50% + 34px);");
  });

  it("wires manual stretch entry to molecule resize corners", () => {
    expect(mainWindowSource).toContain("data-scale-input-popover=\"true\"");
    expect(mainWindowSource).toContain("data-scale-input-corner={input.corner}");
    expect(mainWindowSource).toContain("onDoubleClick={onResizeDoubleClick(corner)}");
    expect(mainWindowSource).toContain("onObjectResizeInputChange: handleObjectResizeInputChange,");
    expect(mainWindowSource).toContain("onObjectResizeInputHome: handleObjectResizeInputHome,");
    expect(mainWindowSource).toContain("onObjectResizeInputKeep: handleObjectResizeInputKeep,");
    expect(mainWindowSource).toContain("aria-label=\"Restore stretch home\"");
    expect(mainWindowSource).toContain("aria-label=\"X stretch percent\"");
    expect(mainWindowSource).toContain("aria-label=\"Y stretch percent\"");
    expect(mainWindowSource).not.toContain("Apply stretch");
  });

  it("wires group 3D rotate to native molecule multi-selections", () => {
    expect(mainWindowSource).toContain("nativeMoleculeObjectIdsForGroupProjectedPlaneTilt");
    expect(mainWindowSource).toContain('data-group-tilt3d-handle="true"');
    expect(mainWindowSource).toContain("handleGroupProjectedPlaneTiltPointerDown");
    expect(mainWindowSource).toContain('"group-projected-plane-tilt"');
    expect(mainWindowSource).toContain("const center = { x: bounds.centerX, y: bounds.centerY }");
    expect(mainWindowSource).toContain("tiltNativeMoleculeObjectsProjectedPlane");
  });

  it("parses manual stretch percentages", () => {
    expect(parseObjectResizeInputPercent("150")).toBe(150);
    expect(parseObjectResizeInputPercent(" 62.5 ")).toBe(62.5);
    expect(parseObjectResizeInputPercent("0")).toBeUndefined();
    expect(parseObjectResizeInputPercent("-4")).toBeUndefined();
    expect(parseObjectResizeInputPercent("")).toBeUndefined();
    expect(objectResizeInputDraftPercent(1.5)).toBe("150");
  });

  it("commits projected-plane 3D rotate as exactly one history entry", () => {
    const startDocument = insertNativeSingleBondMolecule(createPhase4Document("3D Rotate History"), { x: 200, y: 220 });
    const molecule = startDocument.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected native molecule fixture.");
    }

    const result = tiltNativeMoleculeProjectedPlane(
      startDocument,
      molecule.id,
      { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 },
      0,
      Math.PI / 6,
      { tiltYRad: Math.PI / 6 }
    );
    const startHistory = createDocumentHistory(startDocument);
    const committedHistory = projectedPlaneTiltCommitHistory(startHistory, startDocument, result.document);

    expect(result.changed).toBe(true);
    expect(committedHistory.past).toHaveLength(1);
    expect(committedHistory.past[0]).toBe(startDocument);
    expect(committedHistory.present).toBe(result.document);
    expect(committedHistory.future).toEqual([]);
  });

  it("restores the drag-start document on projected-plane 3D rotate cancel paths", () => {
    expect(mainWindowSource.match(/replacePresentDocument\(projectedPlaneTiltDrag\.startDocument\)/g) ?? []).toHaveLength(3);
    expect(mainWindowSource).toContain('setStatus("3D rotate canceled")');
  });

  it("keeps selected molecule fragments highlighted while projected-plane 3D rotate drags", () => {
    expect(mainWindowSource.match(/setSelectedNativeMoleculePart\(projectedPlaneTiltDrag\.target\)/g) ?? []).toHaveLength(4);
    expect(mainWindowSource).not.toContain("projectedPlaneTiltDrag.dragging = true;\n        setActiveEditorObjectId(undefined);\n        setActiveTextEditObjectId(undefined);\n        setActiveAtomLabelEdit(undefined);\n        setHoveredNativeAtom(undefined);\n        setSelectedNativeMoleculePart(undefined);");
  });

  it("resolves molecule corner resize drag as proportional unless shift stretch is active", () => {
    const center = { x: 100, y: 100 };
    const start = { x: 60, y: 60 };

    expect(objectResizeScaleFromDrag(center, start, { x: 40, y: 40 }, false)).toEqual({ x: 1.5, y: 1.5 });
    expect(objectResizeScaleFromDrag(center, start, { x: 20, y: 60 }, false)).toEqual({ x: 1.5, y: 1.5 });
    expect(objectResizeScaleFromDrag(center, start, { x: 40, y: 80 }, false)).toEqual({ x: 1, y: 1 });
    expect(objectResizeScaleFromDrag(center, start, { x: 40, y: 80 }, true)).toEqual({ x: 1.5, y: 0.5 });
    expect(objectResizeReadoutPercent(1.254)).toBe(125);
  });

  it("multiplies molecule resize readouts by the starting molecule scale", () => {
    expect(cumulativeObjectResizeScale({ x: 2, y: 2 }, { x: 1.5, y: 1.5 })).toEqual({ x: 3, y: 3 });
    expect(cumulativeObjectResizeScale({ x: 2, y: 0.5 }, { x: 1.25, y: 0.8 })).toEqual({ x: 2.5, y: 0.4 });
  });

  it("renders the text toolbar as a formatting surface", () => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow, { toolsetId: "core.text" }));

    expect(markup).toContain('data-toolbar-style-controls="text"');
    expect(markup).toContain('data-palette-title-drag-surface="true"');
    expect(markup).toContain('aria-label="Text font"');
    expect(markup).toContain('aria-label="Text size"');
    expect(markup).toContain('aria-label="Text color"');
    expect(markup).toContain('data-color-picker="true"');
    expect(markup).toContain('data-color-picker-trigger="true"');
    expect(markup).toContain('aria-label="Open text color picker"');
    expect(markup).toContain('aria-label="Text style"');
    expect(markup).toContain('aria-label="Text alignment"');
    expect(markup).toContain('aria-label="Letter spacing"');
    expect(markup).toContain('aria-label="Line spacing"');
    expect(markup).toContain('aria-label="Paragraph spacing"');
    expect(markup).toContain('data-command-id="tool.text"');
    expect(markup).toContain('data-command-id="text.spacing.tight"');
    expect(markup).toContain('data-command-id="text.lineHeight.loose"');
    expect(markup).toContain('data-command-id="text.paragraph.medium"');
    expect(markup).toContain('data-command-id="text.script.subscript"');
    expect(markup).toContain('data-command-id="text.script.superscript"');
    expect(appCss).toContain(".toolbar-color-popover");
    expect(appCss).toContain(".color-picker-tabs");
    expect(appCss).toContain(".color-picker-color-panel");
    expect(appCss).toContain(".color-wheel-face");
    expect(appCss).toContain(".color-channel-group");
    expect(appCss).toContain(".color-hex-field");
    expect(appCss).toContain(".color-palette-section");
    expect(appCss).toContain(".color-palette-swatch");
    expect(toolPaletteSource).toContain("8 color Crayola box");
    expect(toolPaletteSource).toContain("Colorblind safe");
    expect(toolPaletteSource).toContain("Seasonal colors:");
  });

  it("renders the art toolbar as a command-backed object surface", () => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow, { toolsetId: "core.art" }));
    const artGroups = getToolsetCommandGroups("core.art");
    const rectDocument = insertNativeArtGraphicObject(
      createPhase4Document("Art Inspector Rect"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const rectArtStyle = createArtInspectorModel({
      document: rectDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(rectDocument),
      requestedPaintTarget: "fill"
    });
    const rectStrokeArtStyle = createArtInspectorModel({
      document: rectDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(rectDocument),
      requestedPaintTarget: "stroke"
    });
    const lineDocument = insertNativeArtGraphicObject(
      createPhase4Document("Art Inspector Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const lineArtStyle = createArtInspectorModel({
      document: lineDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(lineDocument),
      requestedPaintTarget: "fill"
    });
    const freehandDocument = nativeFreehandStrokeDocument(
      createPhase4Document("Art Inspector Freehand"),
      [
        { x: 180, y: 180, pressure: 0.3 },
        { x: 220, y: 196, pressure: 0.8 }
      ],
      "tool.art.pencil"
    );
    const freehandArtStyle = createArtInspectorModel({
      document: freehandDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(freehandDocument),
      requestedPaintTarget: "fill"
    });
    const gradientObjectId = rectDocument.selection.objectIds[0] ?? "";
    const gradientDocument = applyPatches(rectDocument, [{
      op: "updateObject",
      objectId: gradientObjectId,
      changes: {
        style: {
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 1,
            stops: [
              { offset: 0, color: "#1d7f68" },
              { offset: 1, color: "#ffffff", opacity: 0.35 }
            ]
          },
          fillColor: "#1d7f68",
          fillMode: "solid"
        }
      }
    }]);
    const gradientArtStyle = createArtInspectorModel({
      document: gradientDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(gradientDocument),
      requestedPaintTarget: "fill"
    });
    const effectObjectId = rectDocument.selection.objectIds[0] ?? "";
    const effectDocument = applyPatches(rectDocument, [{
      op: "updateObject",
      objectId: effectObjectId,
      changes: {
        style: {
          effects: [{ kind: "glow", color: "#1d7f68", opacity: 0.42, blurPx: 7, spreadPx: 1.2 }]
        }
      }
    }]);
    const effectArtStyle = createArtInspectorModel({
      document: effectDocument,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(effectDocument),
      requestedPaintTarget: "fill"
    });
    const artInspectorMarkup = (
      currentArtStyle: ReturnType<typeof createArtInspectorModel>,
      currentArtStyleTarget: "fill" | "stroke" = "fill"
    ) =>
      renderToStaticMarkup(createElement(ToolPalette, {
        itemGroups: widgetOnlyItemGroups("core.art"),
        activeTool: "tool.select",
        orientation: "horizontal",
        title: "ChemDraft floating Art Toolbar",
        onInvoke: () => undefined,
        widgetState: {
          currentObjectColor: "#111111",
          currentArtStyleTarget,
          currentArtStyle,
          onInvoke: () => undefined
        }
      }));
    const rectInspectorMarkup = artInspectorMarkup(rectArtStyle, "fill");
    const rectStrokeInspectorMarkup = artInspectorMarkup(rectStrokeArtStyle, "stroke");
    const lineInspectorMarkup = artInspectorMarkup(lineArtStyle, "fill");
    const freehandInspectorMarkup = artInspectorMarkup(freehandArtStyle, "fill");
    const gradientInspectorMarkup = artInspectorMarkup(gradientArtStyle, "fill");
    const effectInspectorMarkup = artInspectorMarkup(effectArtStyle, "fill");

    expect(markup).toContain('aria-label="ChemDraft floating Art Toolbar"');
    expect(markup).toContain('data-toolset-id="core.art"');
    expect(markup).toContain('data-command-id="tool.select"');
    expect(markup).toContain('data-command-id="tool.lasso"');
    expect(markup).not.toContain('data-command-id="tool.art.directEdit"');
    expect(markup).toContain('data-command-id="tool.text"');
    expect(markup).toContain('data-command-id="tool.art.rect"');
    expect(markup).toContain('data-command-id="tool.art.roundedRect"');
    expect(markup).toContain('data-command-id="tool.art.circle"');
    expect(markup).toContain('data-command-id="tool.art.ellipse"');
    expect(markup).toContain('data-command-id="tool.art.line"');
    expect(markup).toContain('data-command-id="tool.art.lineWavy"');
    expect(markup).toContain('data-command-id="tool.art.pen"');
    expect(markup).toContain('data-command-id="tool.art.polyline"');
    expect(markup).toContain('data-command-id="tool.art.scissors"');
    expect(markup).toContain('data-command-id="tool.art.measure"');
    expect(markup).toContain('data-command-id="tool.eraser"');
    expect(markup).toContain('data-command-id="tool.art.arrow"');
    expect(markup).toContain('data-command-id="tool.art.arc270"');
    expect(markup).toContain('data-command-id="tool.art.arc90"');
    expect(markup).toContain('data-command-id="tool.art.pencil"');
    expect(markup).toContain('data-command-id="layout.bringForward"');
    expect(markup).toContain('data-command-id="layout.sendToBack"');
    expect(markup).toContain('data-command-id="layout.alignLeft"');
    expect(markup).toContain('data-command-id="layout.alignCenter"');
    expect(markup).toContain('data-command-id="layout.alignRight"');
    expect(markup).toContain('data-command-id="layout.alignTop"');
    expect(markup).toContain('data-command-id="layout.alignMiddle"');
    expect(markup).toContain('data-command-id="layout.alignBottom"');
    expect(markup).toContain('data-command-id="layout.distributeHorizontal"');
    expect(markup).toContain('data-command-id="layout.distributeVertical"');
    expect(markup).toContain('data-command-id="layout.flipHorizontal"');
    expect(markup).toContain('data-command-id="layout.flipVertical"');
    expect(markup).toContain('data-command-id="layout.rotate90"');
    expect(markup).toContain('data-command-id="layout.duplicate"');
    expect(markup).toContain('data-command-id="layout.group"');
    expect(markup).toContain('data-command-id="layout.ungroup"');
    expect(markup).toContain('data-art-command-grid="true"');
    expect(markup.match(/data-art-command-column=/g) ?? []).toHaveLength(4);
    expect(markup).toContain('data-art-command-column="selection"');
    expect(markup).toContain('data-art-command-column="drawing"');
    expect(markup).toContain('data-art-command-column="arrange"');
    expect(markup).toContain('data-art-command-column="boolean"');
    expect(markup).toContain('data-art-shape-flyout-column="true"');
    expect(markup).toContain('data-command-flyout="shapes"');
    expect(markup).toContain('data-command-flyout-menu="shapes"');
    expect(markup.match(/data-art-arrange-column="true"/g) ?? []).toHaveLength(1);
    expect(markup).toContain('data-command-flyout="align"');
    expect(markup).toContain('data-command-flyout="layer"');
    expect(markup).toContain('data-command-flyout="transform"');
    expect(markup).toContain('data-command-flyout-menu="group"');
    expect(markup).toContain('data-art-command-band="true"');
    expect(markup).toContain('data-command-id="art.boolean.union"');
    expect(markup).toContain('data-command-id="art.boolean.subtract"');
    expect(markup).toContain('data-command-id="art.boolean.intersect"');
    expect(markup).toContain('data-command-id="art.boolean.split"');
    expect(markup).not.toContain('data-command-id="tool.art.circleGloss"');
    expect(markup).not.toContain('data-command-id="tool.art.rectShadow"');
    expect(markup).not.toContain('data-command-id="tool.art.arc90Dashed"');
    const booleanCommandIds = new Set(["art.boolean.union", "art.boolean.subtract", "art.boolean.intersect", "art.boolean.split"]);
    expect(artGroups.flat().filter((command) => !booleanCommandIds.has(command.id)).every((command) => command.assetName)).toBe(true);
    expect(artGroups.flat().filter((command) => booleanCommandIds.has(command.id)).every((command) => command.assetName === undefined)).toBe(true);
    expect(markup).not.toContain("data-art-tool-icon=");
    expect(buttonMarkupForCommand(markup, "tool.art.rect")).toContain('data-command-flyout-button="shapes"');
    expect(buttonMarkupForCommand(markup, "tool.art.rect")).toContain('data-toolbar-asset="Art_Shapes"');
    expect(buttonMarkupForCommand(markup, "tool.art.roundedRect")).toContain('data-toolbar-asset="Art_Rounded_Rectangle"');
    expect(buttonMarkupForCommand(markup, "tool.art.pen")).toContain('data-toolbar-asset="Art_Pen"');
    expect(buttonMarkupForCommand(markup, "tool.art.polyline")).toContain('data-toolbar-asset="Art_Polyline"');
    expect(buttonMarkupForCommand(markup, "tool.art.scissors")).toContain('data-toolbar-asset="Art_Scissors"');
    expect(buttonMarkupForCommand(markup, "tool.art.measure")).toContain('data-toolbar-asset="Art_Tape_Measure"');
    expect(buttonMarkupForCommand(markup, "tool.eraser")).toContain('data-toolbar-asset="Art_Eraser"');
    expect(buttonMarkupForCommand(markup, "tool.lasso")).toContain('data-toolbar-asset="Custom_Lasso"');
    expect(buttonMarkupForCommand(markup, "tool.art.arrow")).toContain('data-toolbar-asset="Art_Arrow"');
    expect(buttonMarkupForCommand(markup, "tool.art.arc270")).toContain('data-toolbar-asset="Art_Arc_Circular"');
    expect(buttonMarkupForCommand(markup, "tool.art.arc90")).toContain('data-toolbar-asset="Art_Arc_Quarter"');
    expect(buttonMarkupForCommand(markup, "tool.art.pencil")).toContain('data-toolbar-asset="Art_Pencil"');
    expect(buttonMarkupForCommand(markup, "layout.alignLeft")).toContain('data-toolbar-asset="Custom_Left"');
    expect(buttonMarkupForCommand(markup, "layout.alignLeft")).toContain('data-shortcut-label="⌥⇧⌘L"');
    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).toContain('data-toolbar-asset="Custom_Horizontal"');
    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).toContain('data-distribute-mode="centers"');
    expect(buttonMarkupForCommand(markup, "layout.distributeHorizontal")).toContain('data-shortcut-label="⌥⇧⌘H"');
    expect(buttonMarkupForCommand(markup, "layout.sendToBack")).toContain('data-toolbar-asset="Art_Send_To_Back"');
    expect(buttonMarkupForCommand(markup, "layout.sendToBack")).toContain('data-shortcut-label="⇧⌘["');
    expect(buttonMarkupForCommand(markup, "layout.flipHorizontal")).toContain('data-toolbar-asset="Custom_Flip_Horizontal"');
    expect(buttonMarkupForCommand(markup, "layout.flipVertical")).toContain('data-toolbar-asset="Custom_Flip_Vertical"');
    expect(buttonMarkupForCommand(markup, "layout.rotate90")).toContain('data-toolbar-asset="Custom_Rotation"');
    expect(buttonMarkupForCommand(markup, "layout.duplicate")).toContain('data-toolbar-asset="Art_Bring_Forward"');
    expect(buttonMarkupForCommand(markup, "layout.group")).toContain('data-toolbar-asset="Custom_Group"');
    expect(buttonMarkupForCommand(markup, "layout.ungroup")).toContain('data-toolbar-asset="Custom_Ungroup"');
    expect(rectInspectorMarkup).toContain('data-toolbar-style-controls="art"');
    expect(rectInspectorMarkup).toContain('aria-label="Fill color"');
    expect(rectInspectorMarkup).toContain('aria-label="Open object color picker"');
    expect(rectInspectorMarkup).toContain('data-color-picker="true"');
    expect(rectInspectorMarkup).toContain('data-command-id="object.style.target.fill"');
    expect(rectInspectorMarkup).toContain('data-command-id="object.style.swapFillStroke"');
    expect(rectInspectorMarkup).toContain('aria-label="Art effects"');
    expect(rectInspectorMarkup).toContain('data-art-effect-button="none"');
    expect(rectInspectorMarkup).toContain('data-art-effect-button="shadow"');
    expect(rectInspectorMarkup).toContain('data-art-effect-button="glow"');
    expect(rectInspectorMarkup).toContain('data-art-effect-button="sketch"');
    expect(rectInspectorMarkup).toMatch(/class="art-inspector-row art-inspector-main-row"[\s\S]*data-art-effect-button="sketch"[\s\S]*aria-label="Stroke width"/);
    expect(rectInspectorMarkup).not.toMatch(/class="art-inspector-row art-inspector-stroke-row"[\s\S]*aria-label="Stroke width"/);
    expect(rectInspectorMarkup).not.toContain('data-art-effect-controls=');
    expect(effectInspectorMarkup).toContain('data-art-effect-button="glow"');
    expect(effectInspectorMarkup).toContain('data-art-effect-controls="glow"');
    expect(effectInspectorMarkup).toContain('data-art-effect-present-count="1"');
    expect(effectInspectorMarkup).toContain('data-art-effect-present-all="true"');
    expect(effectInspectorMarkup).toContain('data-art-effect-color-trigger="glow"');
    expect(effectInspectorMarkup).toContain('data-art-inspector-slider="glow-effect-opacity"');
    expect(effectInspectorMarkup).toContain('data-art-inspector-slider="glow-effect-size"');
    expect(rectInspectorMarkup).toContain('aria-label="Stroke width"');
    expect(rectInspectorMarkup).toContain('data-art-inspector-slider="object-opacity"');
    expect(rectInspectorMarkup).toContain('data-art-inspector-slider="fill-opacity"');
    expect(rectInspectorMarkup).toContain('data-art-inspector-slider="stroke-opacity"');
    expect(rectInspectorMarkup).toContain("Obj");
    expect(rectInspectorMarkup).toContain("Fill");
    expect(rectInspectorMarkup).toContain("Stroke");
    expect(rectInspectorMarkup).not.toContain('class="art-stroke-control-label">Width</span>');
    expect(rectInspectorMarkup).not.toContain('aria-label="Dash pattern"');
    expect(rectStrokeInspectorMarkup).toMatch(/class="art-inspector-row art-inspector-main-row"[\s\S]*class="toolbar-color-trigger-label">Stroke<\/span>[\s\S]*aria-label="Dash pattern"[\s\S]*aria-label="No stroke"/);
    expect(rectStrokeInspectorMarkup).not.toContain('class="art-stroke-control-label">Dash</span>');
    expect(rectStrokeInspectorMarkup).not.toMatch(/class="art-inspector-row art-inspector-stroke-row"[\s\S]*aria-label="Dash pattern"/);
    expect(rectInspectorMarkup).not.toContain("Corners");
    expect(rectInspectorMarkup).not.toContain("Line ends");
    expect(gradientInspectorMarkup).toContain('data-art-gradient-controls="fill"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-rail="fill"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-type="linear-gradient"');
    expect(gradientInspectorMarkup).toContain('data-command-id="object.gradient.addStop"');
    expect(gradientInspectorMarkup).toContain('data-command-id="object.gradient.deleteStop.0"');
    expect(gradientInspectorMarkup).toContain('data-command-id="object.gradient.reverseStops"');
    expect(gradientInspectorMarkup).toContain('data-command-id="object.gradient.rotateStops"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-stop-editor="fill"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-active-stop="0"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-stop-color="#1d7f68"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-stop-offset="0"');
    expect(gradientInspectorMarkup).toContain('data-art-gradient-stop-color-trigger="true"');
    expect(gradientInspectorMarkup).toContain('data-art-inspector-slider="gradient-stop-opacity"');
    expect(gradientInspectorMarkup).toContain('aria-label="Drag gradient stop 1 at 0%"');
    expect(gradientInspectorMarkup).toContain('data-command-id="object.gradient.stopOffset.0.0"');
    expect(gradientInspectorMarkup.match(/data-art-gradient-stop=/g) ?? []).toHaveLength(2);
    expect(gradientInspectorMarkup).toContain('data-art-gradient-stop-active="true"');
    expect(gradientInspectorMarkup).toContain("--art-gradient-stop-offset:0%");
    expect(gradientInspectorMarkup).toContain("--art-gradient-stop-offset:100%");
    expect(lineInspectorMarkup).toContain('data-art-fill-supported-count="0"');
    expect(lineInspectorMarkup).toContain('data-art-line-ends-supported-count="1"');
    expect(lineInspectorMarkup).toContain('data-art-fill-support-all="false"');
    expect(lineInspectorMarkup).toContain('data-art-line-ends-support-all="true"');
    expect(lineInspectorMarkup).not.toContain('data-command-id="object.style.target.fill"');
    expect(lineInspectorMarkup).not.toContain('data-art-inspector-slider="fill-opacity"');
    expect(lineInspectorMarkup).toContain('aria-label="Stroke color"');
    expect(lineInspectorMarkup).not.toContain("Line ends");
    expect(lineInspectorMarkup).not.toContain("Corners");
    expect(freehandInspectorMarkup).toContain('data-art-fill-supported-count="0"');
    expect(freehandInspectorMarkup).toContain('data-art-stroke-supported-count="1"');
    expect(freehandInspectorMarkup).not.toContain('data-command-id="object.style.target.fill"');
    expect(freehandInspectorMarkup).toContain('data-command-id="object.style.target.stroke"');
    expect(freehandInspectorMarkup).toContain('aria-label="Stroke color"');
    expect(freehandInspectorMarkup).toContain(">Stroke</span>");
    expect(freehandInspectorMarkup).not.toContain('aria-label="Stroke width"');
    expect(freehandInspectorMarkup).not.toContain('data-art-inspector-slider="fill-opacity"');
    expect(markup).not.toContain('data-command-id="text.color.black"');
    expect(desktopToolsetsSource).toContain('"commandId": "tool.art.eyedropper"');
    expect(desktopToolsetsSource).toContain('"assetName": "Art_Eyedropper"');
    expect(mainWindowSource).toContain("toolBeforeEyedropperRef");
    expect(mainWindowSource).toContain("restoreToolAfterEyedropper");
    expect(mainWindowSource).toContain('tool.id === "tool.art.eyedropper" && activeToolState.activeCommandId === "tool.art.eyedropper"');
    expect(mainWindowSource).toContain('event.key === "Escape" && activeToolCommandIdRef.current === "tool.art.eyedropper"');
    expect(toolPaletteSource).toContain("function ArtToolIcon");
    expect(toolPaletteSource).toContain("IroColorWheel");
    expect(toolPaletteSource).toContain('sliderType: "value"');
    expect(toolPaletteSource).not.toContain("wheelLightness: false");
    expect(toolPaletteSource).toContain("ColorPickerPopoverBody");
    expect(toolPaletteSource).toContain("objectOpacityCommandId");
    expect(toolPaletteSource).toContain("objectStrokeDashCommands");
    expect(toolPaletteSource).toContain("supportsFillAny");
    expect(appCss).toContain('.app-shell[data-active-tool="tool.art.eyedropper"] .page');
    expect(appCss).toContain("cursor: crosshair;");
    expect(appCss).toContain(".art-toolbar-style-controls");
    expect(appCss).toContain("grid-template-rows: 58px auto;");
    expect(appCss).toContain(".art-toolbar-command-band");
    expect(appCss).toContain(".art-toolbar-command-grid");
    expect(appCss).toContain("grid-template-columns: repeat(4, max-content);");
    expect(appCss).toContain("grid-template-rows: auto;");
    expect(appCss).toContain("grid-auto-rows: auto;");
    expect(appCss).toContain("grid-template-columns: minmax(260px, 520px);");
    expect(appCss).toContain("grid-template-columns: 50px minmax(180px, 1fr) 48px;");
    expect(appCss).toContain(".art-inspector-slider-value");
    expect(appCss).toContain(".art-stroke-control-label");
    expect(appCss).toContain(".iro-color-picker .IroColorPicker");
    expect(appCss).toContain('.color-channel-group input[type="number"]::-webkit-inner-spin-button');
    expect(appCss).toContain("appearance: textfield;");
    expect(readFileSync(join(__dirname, "PaletteWindow.tsx"), "utf8")).toContain("new ResizeObserver");
  });

  it("keeps the art inspector color picker dependency license acceptable", () => {
    const iroPackage = JSON.parse(readFileSync(
      join(dirname(require.resolve("@jaames/iro")), "../package.json"),
      "utf8"
    )) as { license: string };

    expect(iroPackage.license).toBe("MPL-2.0");
  });

  it("keeps art boolean commands disabled for a closed shape plus open line", () => {
    const withRect = insertNativeArtGraphicObject(
      createPhase4Document("Mixed Boolean Selection"),
      { x: 220, y: 180 },
      "tool.art.rectFilled"
    );
    const rectId = withRect.selection.objectIds[0];
    const withLine = insertNativeArtGraphicObject(withRect, { x: 320, y: 220 }, "tool.art.line");
    const lineId = withLine.selection.objectIds[0];
    if (!rectId || !lineId) {
      throw new Error("Expected a rectangle and a line.");
    }

    const selected = selectDocumentObjects(withLine, withLine.pages[0].id, [rectId, lineId]);
    const booleanCommands = createLayerActions(selected).filter((command) => command.id.startsWith("art.boolean."));

    expect(booleanCommands).toHaveLength(4);
    expect(booleanCommands.every((command) => command.enabled === false)).toBe(true);
    expect(booleanCommands.every((command) => command.disabledReason === "Select at least two closed art shapes")).toBe(true);
  });

  it("preserves the last native export folder while changing export basenames", () => {
    expect(nativePathDirname("/Users/me/Desktop/figure.svg")).toBe("/Users/me/Desktop");
    expect(nativePathDirname("figure.svg")).toBeUndefined();
    expect(nativePathJoin("/Users/me/Desktop", "figure.pdf")).toBe("/Users/me/Desktop/figure.pdf");
    expect(nativePathJoin(undefined, "figure.pdf")).toBeUndefined();
    expect(nativePathWithBasename("/Users/me/Desktop/figure.svg", "renamed.pdf")).toBe("/Users/me/Desktop/renamed.pdf");
  });

  it("registers built-in and plugin fixture toolsets", () => {
    const toolsets = desktopToolsetRegistry.listToolsets();
    const ids = toolsets.map((toolset) => toolset.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "core.main",
        "core.structure",
        "core.arrows",
        "core.annotations",
        "core.art",
        "core.orbitals",
        "core.layout",
        "core.style",
        "core.text",
        "core.ringInspector",
        "core.drawnStructureSettings"
      ])
    );
    expect(ids).not.toContain(FIXTURE_PLUGIN_TOOLSET_ID);
    expect(desktopToolsetRegistry.require("core.main").defaultVisible).toBe(true);
    expect(desktopToolsetRegistry.require("core.art").preferredWindowSize).toMatchObject({
      width: 420,
      minWidth: 760
    });
    expect(desktopToolsetRegistry.require("core.art").groups.find((group) => group.id === "core.art.freehand")?.items.map((item) => item.commandId)).toEqual([
      "tool.art.pencil",
      "tool.art.brush"
    ]);
    // The fixture toolset comes from the plugin runtime, not the core manifest.
    expect(buildRegistryWithFixture().require(FIXTURE_PLUGIN_TOOLSET_ID).source).toBe("plugin");
  });

  it("keeps duplicated toolbar commands on a shared material-style asset", () => {
    const assetNamesByCommandId = new Map<string, Set<string>>();
    desktopToolsetRegistry.listToolsets().forEach((toolset) => {
      toolset.groups.forEach((group) => {
        group.items.forEach((item) => {
          if (!item.assetName || !item.commandId) {
            return;
          }
          const assetNames = assetNamesByCommandId.get(item.commandId) ?? new Set<string>();
          assetNames.add(item.assetName);
          assetNamesByCommandId.set(item.commandId, assetNames);
        });
      });
    });

    assetNamesByCommandId.forEach((assetNames, commandId) => {
      expect([...assetNames], commandId).toHaveLength(1);
    });
    expect([...assetNamesByCommandId.get("tool.select") ?? []]).toEqual(["Art_Select"]);
    expect([...assetNamesByCommandId.get("tool.text") ?? []]).toEqual(["Art_Text"]);
    expect([...assetNamesByCommandId.get("tool.eraser") ?? []]).toEqual(["Art_Eraser"]);
    expect([...assetNamesByCommandId.get("tool.art.rect") ?? []]).toEqual(["Art_Shapes"]);
    expect([...assetNamesByCommandId.get("layout.alignLeft") ?? []]).toEqual(["Custom_Left"]);
    expect([...assetNamesByCommandId.get("layout.alignCenter") ?? []]).toEqual(["Custom_Center"]);
    expect([...assetNamesByCommandId.get("layout.alignRight") ?? []]).toEqual(["Custom_Right"]);
    expect([...assetNamesByCommandId.get("layout.alignTop") ?? []]).toEqual(["Custom_Top"]);
    expect([...assetNamesByCommandId.get("layout.alignMiddle") ?? []]).toEqual(["Custom_Middle"]);
    expect([...assetNamesByCommandId.get("layout.alignBottom") ?? []]).toEqual(["Custom_Bottom"]);
    expect([...assetNamesByCommandId.get("layout.distributeHorizontal") ?? []]).toEqual(["Custom_Horizontal"]);
    expect([...assetNamesByCommandId.get("layout.distributeVertical") ?? []]).toEqual(["Custom_Vertical"]);
    expect([...assetNamesByCommandId.get("layout.bringToFront") ?? []]).toEqual(["Art_Bring_To_Front"]);
    expect([...assetNamesByCommandId.get("layout.bringForward") ?? []]).toEqual(["Art_Bring_Forward"]);
    expect([...assetNamesByCommandId.get("layout.sendBackward") ?? []]).toEqual(["Art_Send_Backward"]);
    expect([...assetNamesByCommandId.get("layout.sendToBack") ?? []]).toEqual(["Art_Send_To_Back"]);
    expect([...assetNamesByCommandId.get("layout.rotate90") ?? []]).toEqual(["Custom_Rotation"]);
    expect([...assetNamesByCommandId.get("layout.duplicate") ?? []]).toEqual(["Art_Bring_Forward"]);
    expect([...assetNamesByCommandId.get("layout.group") ?? []]).toEqual(["Custom_Group"]);
    expect([...assetNamesByCommandId.get("layout.ungroup") ?? []]).toEqual(["Custom_Ungroup"]);
    expect([...assetNamesByCommandId.get(structureSpin3dCommandId) ?? []]).toEqual(["Custom_Spin_3D"]);
    // Interactive 3D Workspace no longer shares Spin 3D's asset — it renders a title-generated "3D"
    // monogram so the two 3D buttons are visually distinct.
    expect(assetNamesByCommandId.has(structureInteractive3dCommandId)).toBe(false);
  });

  it("keeps sparse floating toolsets compact", () => {
    const mainToolset = desktopToolsetRegistry.require("core.main");
    const textToolset = desktopToolsetRegistry.require("core.text");
    const verticalSizes = desktopToolsetRegistry
      .listToolsets()
      .filter((toolset) => toolset.gridLayout?.orientation !== "horizontal")
      .map((toolset) => toolset.preferredWindowSize?.height ?? 0);

    expect(mainToolset.preferredWindowSize).toMatchObject({ width: 1138, height: 128, minWidth: 860, minHeight: 124 });
    expect(textToolset.gridLayout).toMatchObject({ orientation: "horizontal" });
    expect(textToolset.preferredWindowSize).toMatchObject({ width: 590, height: 112, minWidth: 520, minHeight: 104 });
    expect(Math.max(...verticalSizes)).toBeLessThanOrEqual(224);
  });

  it("keeps the main text controls compact and two-row balanced", () => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow));
    const fontIndex = markup.indexOf('aria-label="Text font"');
    const boldIndex = markup.indexOf('data-command-id="text.bold"');

    expect(fontIndex).toBeGreaterThan(-1);
    expect(boldIndex).toBeGreaterThan(fontIndex);
    // Two 24px rows, content-sized (no fixed 344px width / `1fr` filler), with the font box exactly
    // 4 grid cells and the size box 3 — so both rows are the same width and columns line up.
    expect(appCss).toContain("grid-template-rows: 24px 24px;");
    expect(appCss).toContain("width: calc(var(--cd-control-height) * 4 + var(--cd-space-2) * 3);");
    expect(appCss).toContain("width: calc(var(--cd-control-height) * 3 + var(--cd-space-2) * 2);");
    expect(appCss).toContain(".tool-palette.floating.horizontal.main-style-palette");
    expect(appCss).toContain("max-height: 64px;");
    expect(appCss).toContain(".tool-palette.horizontal.main-style-palette .tool-group:last-of-type");
    expect(appCss).toContain(
      ".tool-palette.horizontal.main-style-palette,\n.tool-palette.floating.horizontal.main-style-palette {\n  padding-right: 10px;"
    );
    expect(appCss).not.toContain(
      ".tool-palette.horizontal .tool-group:last-of-type,\n.tool-palette.floating.horizontal .tool-group:last-of-type {"
    );
    expect(appCss).not.toContain(
      ".tool-palette.horizontal,\n.tool-palette.floating.horizontal {\n  padding-right: 10px;"
    );
  });

  it("clips narrow palette titles away from the close control", () => {
    const markup = renderToStaticMarkup(createElement(PaletteWindow, { toolsetId: "plugin.fixture" }));

    expect(markup).toContain('data-palette-title-drag-surface="true"');
    expect(appCss).toContain(".palette-title-label");
    expect(appCss).toContain("text-overflow: ellipsis;");
    expect(appCss).toContain("left: 4px;");
  });

  it("builds View > Toolbars menu items from registered toolsets", () => {
    const menu = getToolbarsMenuModel(new Set(["core.main"]), buildRegistryWithFixture());

    expect(menu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Main Toolbar",
          commandId: "view.toolset.toggle.core.main",
          checked: true
        }),
        expect.objectContaining({
          title: "Text Toolbar",
          commandId: "view.toolset.toggle.core.text",
          checked: false
        }),
        expect.objectContaining({
          title: "Art Toolbar",
          commandId: "view.toolset.toggle.core.art",
          checked: false
        }),
        expect.objectContaining({
          title: "Fixture Plugin Toolbar",
          commandId: "view.toolset.toggle.plugin.fixture",
          checked: false,
          source: "plugin"
        })
      ])
    );
  });

  it("applies persisted toolbar layout state to startup registry and menu models", () => {
    const registry = createDesktopToolsetRegistry({
      version: 1,
      toolsetOrder: ["user.quick", "core.text", "core.main"],
      toolsetOverrides: [
        {
          toolsetId: "core.main",
          title: "My Main Toolbar",
          visible: false,
          hiddenCommandIds: ["tool.lasso"],
          itemOrder: {
            "core.main.selection": ["tool.text", "tool.select", "tool.eraser"]
          }
        }
      ],
      userToolsets: [
        {
          id: "user.quick",
          title: "My Quick Tools",
          source: "user",
          defaultVisible: true,
          defaultMode: "floating",
          groups: [
            {
              id: "user.quick.tools",
              items: [
                { commandId: "tool.select", title: "Selection Tool" },
                { commandId: "tool.eraser", title: "Eraser Tool" }
              ]
            }
          ]
        }
      ]
    });
    const menu = getToolbarsMenuModel(new Set(["user.quick"]), registry);

    expect(registry.listToolsets().map((toolset) => toolset.id).slice(0, 3)).toEqual([
      "user.quick",
      "core.text",
      "core.main"
    ]);
    expect(registry.require("core.main").title).toBe("My Main Toolbar");
    expect(registry.require("core.main").defaultVisible).toBe(false);
    expect(menu[0]).toMatchObject({
      title: "My Quick Tools",
      commandId: "view.toolset.toggle.user.quick",
      checked: true,
      source: "user"
    });
    const mainCommands = getToolsetCommandGroups("core.main", registry)[0].map((command) => command.id);
    // The legacy per-group order folds onto the flattened single-group Main toolbar: the listed ids
    // lead, the hidden lasso is gone, and the rest of the toolbar follows in manifest order.
    expect(mainCommands.slice(0, 3)).toEqual(["tool.text", "tool.select", "tool.eraser"]);
    expect(mainCommands).not.toContain("tool.lasso");
  });

  it("creates toggle commands for every registered toolset", () => {
    const toggles = getToolsetToggleActions(buildRegistryWithFixture());

    expect(toggles.map((command) => command.id)).toEqual(
      expect.arrayContaining(["view.toolset.toggle.core.structure", "view.toolset.toggle.plugin.fixture"])
    );
    expect(toggles.every((command) => command.category === "view")).toBe(true);
  });

  it("uses live toolbar titles and current history availability in the shell catalog", () => {
    const pluginCommands = allShellCommands(createPhase4Document(), undefined, {
      registry: buildRegistryWithFixture()
    });
    expect(pluginCommands).toContainEqual(
      expect.objectContaining({
        id: "view.toolset.toggle.plugin.fixture",
        title: "Toggle Fixture Plugin Toolbar"
      })
    );

    const customizedRegistry = createDesktopToolsetRegistry({
      version: 1,
      toolsetOverrides: [{ toolsetId: "core.main", title: "My Lab Toolbar" }],
      userToolsets: [
        {
          id: "user.quick",
          title: "My Quick Tools",
          source: "user",
          defaultVisible: false,
          defaultMode: "floating",
          groups: [
            {
              id: "user.quick.items",
              items: [{ commandId: "tool.select", title: "Selection Tool" }]
            }
          ]
        }
      ]
    });
    const commands = allShellCommands(createPhase4Document(), undefined, {
      availability: { canUndo: true, canRedo: false },
      registry: customizedRegistry
    });

    expect(commands).toContainEqual(
      expect.objectContaining({ id: "view.toolset.toggle.core.main", title: "Toggle My Lab Toolbar" })
    );
    expect(commands).toContainEqual(
      expect.objectContaining({ id: "view.toolset.toggle.user.quick", title: "Toggle My Quick Tools" })
    );
    expect(commands.find((command) => command.id === "edit.undo")?.enabled).toBe(true);
    expect(commands.find((command) => command.id === "edit.redo")?.enabled).toBe(false);
  });

  it("renders an independent plugin fixture toolset surface", () => {
    const markup = renderToStaticMarkup(
      createElement(PaletteWindow, {
        toolsetId: FIXTURE_PLUGIN_TOOLSET_ID,
        initialRegistry: buildRegistryWithFixture()
      })
    );

    expect(markup).toContain(`data-toolset-id="${FIXTURE_PLUGIN_TOOLSET_ID}"`);
    expect(markup).toContain(`data-command-id="${FIXTURE_PLUGIN_PING_COMMAND_ID}"`);
    expect(markup).toContain("Ping");
    expect(markup).not.toContain("canvas-region");
  });

  it("ships only the declared transitional stub tools, each disabled with a reason", () => {
    // The exact set of ids still awaiting their wiring slice (docs/shipped/README.md, Toolbar
    // Wiring and Honesty). Each wiring phase shrinks this list; it must reach empty at closeout. Anything
    // disabled outside this list is either a live selection-dependent command or a regression:
    // wire it or retire it.
    const expectedTransitionalStubs: string[] = [];
    expect([...TRANSITIONAL_STUB_COMMAND_IDS].sort()).toEqual(expectedTransitionalStubs);

    // Every declared stub really is a disabled-with-reason spec in the shipped catalog.
    const catalog = withStandaloneDrawingToolCommands(getToolsetCommandSpecs());
    const catalogById = new Map(catalog.map((command) => [command.id, command]));
    expectedTransitionalStubs.forEach((id) => {
      const spec = catalogById.get(id);
      expect(spec, `${id} missing from the shell catalog`).toBeDefined();
      expect(spec?.enabled, `${id} should be disabled until its slice lands`).toBe(false);
      expect(spec?.disabledReason, `${id} must carry a disabled reason`).toBeTruthy();
    });

    // And every manifest-disabled spec is either a declared stub or a live selection-dependent
    // layout command — nothing disabled hides outside the declaration.
    getToolsetCommandSpecs()
      .filter((command) => command.enabled === false)
      .forEach((command) => {
        expect(command.disabledReason, `${command.id} must carry a disabled reason`).toBeTruthy();
        expect(
          TRANSITIONAL_STUB_COMMAND_IDS.has(command.id) || /^layout\./.test(command.id),
          `${command.id} is disabled but neither a declared stub nor a live layout command`
        ).toBe(true);
      });

    const enabledNativeStructureTools = [
      "tool.bond",
      "tool.wedgeBond",
      "tool.hashedBond",
      "tool.dashedBond",
      "tool.boldBond",
      "tool.cyclopentane",
      "tool.cyclohexane",
      "tool.benzene",
      "tool.chairCyclohexaneA",
      "tool.chairCyclohexaneB"
    ];
    enabledNativeStructureTools.forEach((commandId) => {
      expect(TRANSITIONAL_STUB_COMMAND_IDS.has(commandId)).toBe(false);
    });

    // Retired command ids must be gone from the whole shell catalog, not just disabled.
    const retiredCommandIds = [
      // "tool.mechanismArrow" was retired as an unimplemented stub and later REINTRODUCED as the
      // real electron-pushing arrow tool, so it is deliberately absent from this list.
      "tool.arrows",
      "tool.templateGrid",
      "tool.toolOptions",
      "view.toolset.resetLayout",
      "view.toolset.resetAllLayouts",
      "view.toolset.createUserToolset",
      "view.toolset.cloneToolset",
      "style.importStyleSheet",
      "style.bondStroke",
      "style.textSize",
      "style.preset.synthetic"
    ];
    retiredCommandIds.forEach((id) => {
      expect(catalogById.has(id), `${id} is retired and must not be in the catalog`).toBe(false);
    });
  });

  it("includes brackets and arrows in the ordered SVG paint runs", () => {
    // Ordinary paint and hits share the ordered surface; overlays retain edit chrome only.
    expect(editorPageSvgSurfaceIncludesObject({
      id: "bracket_001",
      type: "bracket",
      x: 10, y: 10, width: 16, height: 64, rotation: 0, style: {},
      bracketKind: "curly",
      containedObjectIds: []
    } as DocumentObject)).toBe(true);
    expect(editorPageSvgSurfaceIncludesObject({
      id: "arrow_001",
      type: "reaction-arrow",
      x: 10, y: 10, width: 120, height: 24, rotation: 0, style: {},
      arrowKind: "forward",
      start: { kind: "point", point: { x: 10, y: 22 } },
      end: { kind: "point", point: { x: 130, y: 22 } },
      labels: []
    } as DocumentObject)).toBe(true);
    // Text still comes from the surface.
    expect(editorPageSvgSurfaceIncludesObject({
      id: "text_001",
      type: "text",
      x: 10, y: 10, width: 40, height: 24, rotation: 0, style: {},
      text: "A",
      spans: []
    } as DocumentObject)).toBe(true);
  });

  it("lets arrows and art shapes start on top of an existing object", () => {
    // handleObjectPointerDown stops propagation, so a tool with no branch there is a dead click
    // over any molecule, text, or graphic — which is exactly how orbitals are meant to be drawn.
    const objectHandler = mainWindowSource.slice(
      mainWindowSource.indexOf("const handleObjectPointerDown"),
      mainWindowSource.indexOf("function isTransformHandleSecondPress")
    );

    expect(objectHandler).toContain("reactionArrowKindForToolCommand(activeToolState.activeCommandId)");
    expect(objectHandler).toContain('startNativePlacementDrag(event, point, { kind: "arrow", arrowKind })');
    // A generic art branch after the polyline/pen/freehand special cases covers the orbitals.
    expect(objectHandler).toContain("applyNativeArtDocumentAtPoint(point, activeNativeArtTool.commandId)");
  });

  it("cancels an in-flight placement drag on Escape instead of leaving it armed", () => {
    // Escape used to only switch to Select, leaving nativePlacementDragRef live — the eventual
    // pointerup then committed the arrow/chain/bond the user had just canceled.
    expect(mainWindowSource).toContain('event.key === "Escape" && nativePlacementDragRef.current');
    expect(mainWindowSource).toContain("cancelNativePlacementDrag();");
    // The cancel must precede the generic drawing-tool escape that switches to Select.
    const cancelAt = mainWindowSource.indexOf('event.key === "Escape" && nativePlacementDragRef.current');
    const genericAt = mainWindowSource.indexOf('activeToolCommandIdRef.current !== "tool.select" &&');
    expect(cancelAt).toBeGreaterThan(-1);
    expect(genericAt).toBeGreaterThan(cancelAt);
    // And it must restore the pre-drag document rather than keep the preview.
    expect(mainWindowSource).toContain("replacePresentDocument(drag.startDocument);");
  });

  it("treats art style presets as compat-only but keeps other unshipped art tools offered", () => {
    const shipped = new Set(getToolsetCommandSpecs().map((command) => command.id));

    // Registered for compatibility, deliberately on no toolbar — the same reasoning that retired
    // tool.shapeShadow, so Customize must not hand them back.
    expect(shipped.has("tool.art.rectShadow")).toBe(false);
    expect(isCompatOnlyArtVariantCommandId("tool.art.rectShadow", shipped)).toBe(true);
    expect(isCompatOnlyArtVariantCommandId("tool.art.circleGloss", shipped)).toBe(true);
    expect(isCompatOnlyArtVariantCommandId("tool.art.lineDashed", shipped)).toBe(true);

    // Tools that really do ship stay offered.
    expect(isCompatOnlyArtVariantCommandId("tool.art.rect", shipped)).toBe(false);
    expect(isCompatOnlyArtVariantCommandId("tool.art.pen", shipped)).toBe(false);

    // And so do live tools that simply are not on a default toolbar. A style preset draws its base
    // tool's shape with a canned style; these draw something the base tool cannot, so hiding them
    // makes a real tool unreachable rather than retiring a duplicate.
    expect(shipped.has("tool.art.directEdit")).toBe(false);
    expect(isCompatOnlyArtVariantCommandId("tool.art.directEdit", shipped)).toBe(false);
    expect(shipped.has("tool.art.arc120")).toBe(false);
    expect(isCompatOnlyArtVariantCommandId("tool.art.arc120", shipped)).toBe(false);

    // The rule is scoped to art commands only.
    expect(isCompatOnlyArtVariantCommandId("tool.bond", shipped)).toBe(false);
  });

  it("exposes active tool state without rendering fake chemistry", () => {
    const markup = renderToStaticMarkup(
      createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: true })
    );

    expect(markup).toContain('data-active-tool="tool.select"');
    expect(markup).toContain('data-active-tool-kind="selection"');
    expect(markup).not.toContain("Atom Label Tool");
    expect(markup).not.toContain("Single Bond active");
  });

  it("uses custom toolbar assets for the expanded palette", () => {
    const toolCommands = paletteGroups.flat();

    expect(toolCommands.length).toBeGreaterThanOrEqual(49);
    expect(toolCommands.some((command) => command.assetName === "Custom_Bond_Wedge")).toBe(true);
    expect(toolCommands.some((command) => command.assetName === "Custom_Arrow_Equilibrium")).toBe(true);
    expect(toolCommands.some((command) => command.assetName === "Custom_Flip_Horizontal")).toBe(true);
    expect(toolCommands.some((command) => command.assetName === "Custom_Structure_Cleanup")).toBe(true);
    expect(toolCommands.some((command) => command.assetName === "Custom_Spin_3D")).toBe(true);
    expect(toolCommands.some((command) => command.assetName === "Custom_Structure_Cleanup_3D")).toBe(true);
    expect(toolCommands.some((command) => command.id === structureCleanup3dCommandId)).toBe(true);
  });

  it("keeps toolbar shortcuts in delayed hover tooltips instead of visible icon badges", () => {
    const bondCommand = getToolsetCommandSpecs().find((command) => command.id === "tool.bond");
    const wedgeCommand = getToolsetCommandSpecs().find((command) => command.id === "tool.wedgeBond");
    const cleanupCommand = getToolsetCommandSpecs().find((command) => command.id === structureCleanupCommandId);
    const pOrbitalCommand = getToolsetCommandSpecs().find((command) => command.id === "tool.pOrbital");
    if (!bondCommand || !wedgeCommand || !cleanupCommand || !pOrbitalCommand) {
      throw new Error("Expected toolbar commands.");
    }

    const markup = renderToStaticMarkup(
      createElement(ToolPalette, {
        groups: [[bondCommand, wedgeCommand, cleanupCommand, pOrbitalCommand]],
        mode: "floating",
        orientation: "horizontal",
        onInvoke: () => undefined
      })
    );
    const bondMarkup = buttonMarkupForCommand(markup, "tool.bond");
    const wedgeMarkup = buttonMarkupForCommand(markup, "tool.wedgeBond");
    const cleanupMarkup = buttonMarkupForCommand(markup, structureCleanupCommandId);
    const pOrbitalMarkup = buttonMarkupForCommand(markup, "tool.pOrbital");
    const verticalMarkup = renderToStaticMarkup(
      createElement(ToolPalette, { groups: [[bondCommand]], onInvoke: () => undefined })
    );
    const verticalBondMarkup = buttonMarkupForCommand(verticalMarkup, "tool.bond");

    expect(bondMarkup).toContain('data-command-id="tool.bond"');
    expect(bondMarkup).toContain('data-shortcut-label="M"');
    expect(bondMarkup).toContain('data-tooltip="Single Bond: Draw a bond. Long-press for bond variants. (M)"');
    expect(bondMarkup).toContain('class="tool-tooltip"');
    expect(bondMarkup).toContain(">Single Bond</span>");
    expect(bondMarkup).toContain(">Draw a bond. Long-press for bond variants.</span>");
    expect(bondMarkup).toContain(">M</span>");
    expect(bondMarkup).not.toContain("toolset action");
    expect(wedgeMarkup).toContain('data-shortcut-label="No shortcut"');
    expect(wedgeMarkup).toContain('data-tooltip="Solid Wedge Bond"');
    expect(wedgeMarkup).toContain(">Solid Wedge Bond</span>");
    expect(wedgeMarkup).not.toContain("toolset action");
    expect(pOrbitalMarkup).toContain('data-shortcut-label="No shortcut"');
    expect(pOrbitalMarkup).toContain('data-tooltip="p Orbital Tool"');
    expect(pOrbitalMarkup).not.toContain("Requires an active structure editor");
    expect(pOrbitalMarkup).not.toContain("EditorAdapter");
    expect(pOrbitalMarkup).not.toContain("p Orbital Tool (No shortcut)");
    expect(bondMarkup).not.toContain('title="Single Bond (M)"');
    expect(verticalBondMarkup).not.toContain('title="Single Bond (M)"');
    expect(bondMarkup).not.toContain("with-shortcut");
    expect(markup).not.toContain('class="shortcut"');
    expect(markup).toContain("icon-button-shell");
    expect(markup).toContain('data-tooltip-delay-ms="500"');
    expect(markup).toContain('data-tooltip-owner-id="');
    expect(markup).not.toContain("data-tooltip-visible");
    expect(cleanupMarkup).toContain('class="icon-button structure-cleanup-button"');
    expect(cleanupMarkup).toContain('data-tooltip="Clean up Structure 2D (⇧⌘K)"');
    expect(cleanupMarkup).toContain(">Clean up Structure 2D</span>");
    expect(cleanupMarkup).toContain(">⇧⌘K</span>");
    expect(cleanupMarkup).not.toContain("toolset action");
    expect(appCss).toContain(".tool-tooltip");
    expect(appCss).not.toContain("@keyframes cd-tooltip-auto-hide");
    expect(appCss).not.toContain(".icon-button-shell:hover .tool-tooltip");
    expect(appCss).toContain('.icon-button-shell[data-tooltip-visible="true"] .tool-tooltip');
    expect(appCss).toContain(".tool-palette.horizontal .tool-tooltip");
    expect(appCss).toContain(".tool-palette.vertical .tool-tooltip");
    expect(appCss).toContain(".tool-palette.floating.horizontal.main-style-palette .tool-tooltip");
    expect(appCss).toMatch(/\.web-floating-palette \{[\s\S]*overflow: visible;/);
    expect(appCss).toMatch(/\.tool-palette\.horizontal \.tool-tooltip,[\s\S]*top: calc\(100% \+ 7px\);[\s\S]*bottom: auto;/);
    expect(appCss).not.toMatch(/\.tool-palette\.horizontal \.tool-tooltip,[\s\S]*bottom: calc\(100% \+ 6px\);/);
    expect(appCss).toContain("top: calc(200% + 8px);");
    expect(appCss).toContain("overflow: visible;");
    expect(appCss).not.toContain("animation: cd-tooltip-auto-hide");
    expect(appCss).not.toContain("transition-delay: 450ms;");
    expect(appCss).toContain("white-space: normal;");
    expect(appCss).toContain("overflow-wrap: anywhere;");
    expect(appCss).toContain('.icon-button[data-command-id="structure.cleanup2d"] .tool-icon-image');
    expect(toolbarTooltipSource).toContain("const TOOLTIP_DELAY_MS = 500");
    expect(toolbarTooltipSource).toContain("pendingTooltipIdRef.current === tooltipId");
    expect(toolPaletteSource).toContain("onClickCapture={() => onTooltipLeave?.()}");
    expect(toolPaletteSource).not.toContain("onMouseEnter={() => onTooltipEnter?.()}");
    expect(toolPaletteSource).not.toContain("onMouseLeave={() => onTooltipLeave?.()}");
    expect(toolPaletteSource).not.toContain("setTimeout(clearVisibleTooltip, 3200)");
  });

  it("keeps functional metadata on asset-backed palette commands", () => {
    const assetCommands = paletteGroups.flat().filter((command) => command.assetName);
    const eyedropperCommand = getToolsetCommandSpecs().find((command) => command.id === "tool.art.eyedropper");
    const measureCommand = getToolsetCommandSpecs().find((command) => command.id === "tool.art.measure");

    expect(assetCommands.length).toBeGreaterThanOrEqual(48);
    expect(assetCommands.every((command) => command.category)).toBe(true);
    expect(assetCommands.some((command) => command.description?.includes("toolset action"))).toBe(false);
    expect(eyedropperCommand).toMatchObject({
      id: "tool.art.eyedropper",
      title: "Eyedropper",
      assetName: "Art_Eyedropper",
      category: "art"
    });
    expect(measureCommand).toMatchObject({
      id: "tool.art.measure",
      title: "Tape Measure",
      assetName: "Art_Tape_Measure",
      category: "art"
    });
    expect(assetCommands.find((command) => command.assetName === "Custom_Bond_Wedge")).toMatchObject({
      id: "tool.wedgeBond",
      title: "Solid Wedge Bond",
      category: "structure"
    });
    expect(assetCommands.find((command) => command.assetName === "Custom_Structure_Cleanup")).toMatchObject({
      id: structureCleanupCommandId,
      title: "Clean up Structure 2D",
      shortcut: "Shift+Cmd+K",
      shortcutLabel: "⇧⌘K",
      category: "structure"
    });
    expect(assetCommands.find((command) => command.id === structureSpin3dCommandId)).toMatchObject({
      id: structureSpin3dCommandId,
      title: "Spin 3D",
      assetName: "Custom_Spin_3D",
      category: "structure"
    });
    // Interactive 3D Workspace is asset-less now (title-generated "3D" monogram), so it isn't among
    // the asset-backed commands.
    expect(assetCommands.find((command) => command.id === structureInteractive3dCommandId)).toBeUndefined();
    expect(assetCommands.find((command) => command.id === structureCleanup3dCommandId)).toMatchObject({
      id: structureCleanup3dCommandId,
      title: "3D Cleanup",
      assetName: "Custom_Structure_Cleanup_3D",
      category: "structure"
    });
    expect(assetCommands.find((command) => command.id === structureRotate3dCommandId)).toBeUndefined();
  });

  it("places cleanup in the main toolbar chrome cluster instead of a vague disabled options button", () => {
    // The Main toolbar is one flattened group now; the chrome cluster is its tail segment (after the
    // last divider), so assert its contiguous order at the end instead of indexing a per-section group.
    const mainCommandIds = getToolsetCommandGroups("core.main")[0].map((command) => command.id);
    const chromeCluster = [
      "style.color",
      "tool.settings",
      structureCleanupCommandId,
      structureSpin3dCommandId,
      structureInteractive3dCommandId,
      structureCleanup3dCommandId
    ];

    expect(mainCommandIds.slice(-chromeCluster.length)).toEqual(chromeCluster);
    expect(mainCommandIds).not.toContain("tool.toolOptions");
    expect(mainCommandIds.filter((id) => id === structureCleanupCommandId)).toHaveLength(1);
    expect(mainCommandIds.filter((id) => id === structureInteractive3dCommandId)).toHaveLength(1);
    expect(mainCommandIds.filter((id) => id === structureCleanup3dCommandId)).toHaveLength(1);
    expect(mainCommandIds.filter((id) => id === structureRotate3dCommandId)).toHaveLength(0);
  });

  it("routes palette events as command ids only", () => {
    expect(createPaletteCommandPayload("tool.select")).toEqual({ commandId: "tool.select" });
    expect(Object.keys(createPaletteCommandPayload("tool.select"))).toEqual(["commandId"]);
    expect(createToolsetActiveToolPayload("tool.text")).toEqual({ commandId: "tool.text" });
    expect(createToolsetTextStylePayload({
      ...DefaultNativeTextStyle,
      color: "#1f5fbf",
      textAlign: "right"
    }, "superscript")).toEqual({
      currentTextStyle: {
        ...DefaultNativeTextStyle,
        color: "#1f5fbf",
        textAlign: "right"
      },
      currentTextScript: "superscript"
    });
    expect(createToolsetCommandPayload("plugin.fixture.toolset.ping")).toEqual({
      commandId: "plugin.fixture.toolset.ping"
    });
  });

  it("keeps native toolset window state events narrow and serializable", () => {
    expect(TOOLSET_ACTIVE_TOOL_EVENT).toBe("chemdraft://toolset-active-tool");
    expect(TOOLSET_ACTIVE_TOOL_REQUEST_EVENT).toBe("chemdraft://toolset-active-tool-request");
    expect(TOOLSET_TEXT_STYLE_EVENT).toBe("chemdraft://toolset-text-style");
    expect(TOOLSET_TEXT_STYLE_REQUEST_EVENT).toBe("chemdraft://toolset-text-style-request");
    expect(TOOLSET_WINDOW_STATE_EVENT).toBe("chemdraft://toolset-window-state");
    expect(PALETTE_COMMAND_PREVIEW_EVENT).toBe("chemdraft://palette-command-preview");
    expect(PALETTE_COMMAND_COMMIT_EVENT).toBe("chemdraft://palette-command-commit");
    expect(PALETTE_COMMAND_CANCEL_EVENT).toBe("chemdraft://palette-command-cancel");
    expect(createToolsetWindowStatePayload("core.structure", true, false, { x: 120, y: 180 })).toEqual({
      toolsetId: "core.structure",
      open: true,
      focused: false,
      position: { x: 120, y: 180 }
    });
  });

  it("does not show fake chemistry objects on a blank document", () => {
    const markup = renderToStaticMarkup(
      createElement(MainWindow, { initialPaletteMode: "floating", nativePalette: true })
    );

    expect(markup).not.toContain("molecule-object");
    expect(markup).not.toContain("reaction");
    expect(markup).not.toContain("product");
    expect(markup).not.toContain("CCO");
  });

  it("renders Phase 5 chemistry properties only for real selected molecule objects", () => {
    const document = applyAnalysisToSelectedMolecule(
      insertAdapterFallbackMolecule(createPhase4Document("Chemistry Fixture")),
      {
        input: { format: "smiles", value: "CCO" },
        validation: { valid: true, errors: [], warnings: [] },
        properties: {
          formula: "C2H6O",
          averageMass: 46.069,
          exactMass: 46.0419,
          totalCharge: 0,
          atomCount: 3,
          bondCount: 2,
          stereochemistry: []
        },
        warnings: []
      }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("molecule-object");
    expect(markup).toContain("C2H6O");
    expect(markup).toContain("avg 46.069");
    expect(markup).toContain("exact 46.0419");
  });

  it("renders native single-bond molecules as document-backed bond geometry", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Bond Render"), { x: 200, y: 220 });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("native-single-bond");
    expect(markup).toContain('data-page-svg-surface="true"');
    expect(markup).not.toContain('class="molecule-glyph"');
    expect(markup).toContain('data-structure="CC"');
    expect(markup).toContain('data-style-preset-id="chemdraft.synthetic"');
    expect(markup).toContain('stroke-width="2"');
    expect(markup).toContain('stroke-linecap="butt"');
    expect(markup).toContain("native-molecule-selected");
    expect(markup).toContain("native-molecule-selection-blob");
    expect(markup).toContain('data-selection-blob="true"');
    expect(markup).toContain("native-whole-selection-bond");
    expect(markup).toContain("native-bond-selection-connector");
    expect(markup).toContain("native-selection-blob-bond");
    expect(markup).toContain("native-selection-blob-atom");
    expect(markup).toContain('data-bond-selection-connectors="true"');
    expect(markup).toContain("native-whole-selection-atom");
    expect(markup).toContain('data-whole-molecule-selection="true"');
    expect(markup).not.toContain('data-selection-rotate-handle="true"');
    expect(markup).not.toContain('data-rotate-icon="double-headed"');
    expect(markup).not.toContain('data-rotate-readout="true"');
    expect(markup).not.toContain('data-selection-tilt3d-handle="true"');
    expect(markup).not.toContain('data-tilt3d-icon="circular-arrow"');
    expect(markup).not.toContain('data-tilt3d-readout="true"');
    expect(markup.match(/data-object-resize-corner=/g) ?? []).toHaveLength(4);
    expect(markup).toContain('data-object-resize-corner="top-left"');
    expect(markup).toContain('data-object-resize-corner="top-right"');
    expect(markup).toContain('data-object-resize-corner="bottom-left"');
    expect(markup).toContain('data-object-resize-corner="bottom-right"');
    expect(markup).not.toContain('data-object-resize-readout="true"');
    expect(markup).not.toContain("data-text-resize-edge");
    expect(markup).not.toContain("Rotate selected molecule");
    expect(markup).not.toContain("3D rotate selected molecule");
    expect(markup).toContain("native-bond-hit-target");
    expect(markup).toContain("native-atom-hit-target");
    expect(markup).toContain("Molecule C2H6");
    expect(markup).not.toContain("adapter-backed");
  });

  it("renders selected native art with generic object transform controls", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Art Render"),
      { x: 220, y: 180 },
      "tool.art.roundedRectShadow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("graphic-object");
    expect(markup).not.toContain("art-transform-qa-panel");
    expect(markup).toContain('data-graphic-kind="rect"');
    expect(markup).toContain('data-object-type="graphic"');
    expect(markup).not.toContain("art-object-content");
    expect(markup).not.toContain("graphic-object selected");
    expect(markup).toContain('id="graphic-effects-');
    expect(markup).toContain('filterUnits="userSpaceOnUse"');
    expect(markup).not.toContain('x="-40%"');
    expect(markup).toContain("feOffset");
    expect(markup).toContain('data-graphic-effect-source="true"');
    expect(markup).toContain('filter="url(#graphic-effects-');
    expect(markup).toContain('rx="7"');
    expect(markup).toContain('data-graphic-corner-radius-handle="true"');
    expect(markup).toContain('data-graphic-corner-radius-readout="true"');
    expect(markup).toContain('data-graphic-interaction-mode="corner-radius-edit"');
    expect(markup).toContain("Radius: 7 px");
    expect(markup).toContain('data-art-transform-frame="true"');
    expect(markup).toContain('data-has-tilt3d="true"');
    expect(markup).not.toContain("art-object-transform-frame");
    expect(markup).toContain("object-resize-handle");
    expect(markup).toContain('data-object-resize-corner="top-left"');
    expect(markup).not.toContain("object-rotate-handle");
    expect(markup).not.toContain("object-tilt3d-handle");
    expect(markup).not.toContain("art-object-tilt-handle");
    expect(markup).not.toContain("native-molecule-transform-frame");
    expect(markup).not.toContain("molecule-resize-handle");

    const glowLineDocument = insertNativeArtGraphicObject(
      createPhase4Document("Art Glow Line Render"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const glowLineObjectId = glowLineDocument.selection.objectIds[0] ?? "";
    const glowLineWithEffect = applyPatches(glowLineDocument, [{
      op: "updateObject",
      objectId: glowLineObjectId,
      changes: {
        style: {
          effects: [{ kind: "glow", color: "#fdd835", opacity: 0.65, blurPx: 8, spreadPx: 2 }]
        }
      }
    }]);
    const glowLineMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: glowLineWithEffect,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(glowLineMarkup).toContain('filterUnits="userSpaceOnUse"');
    expect(glowLineMarkup).toContain('y="-38"');
    expect(glowLineMarkup).toContain('flood-color="#fdd835"');

    const radiusReadoutRotated = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: { rotation: 37 }
    }]);
    const radiusReadoutRotatedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: radiusReadoutRotated,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(radiusReadoutRotatedMarkup).toContain('data-graphic-corner-radius-readout="true"');
    expect(radiusReadoutRotatedMarkup).toContain("rotate(-37deg)");

    const noFillRectDocument = insertNativeArtGraphicObject(
      createPhase4Document("No Fill Rect Hit Render"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const noFillRectMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: noFillRectDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(noFillRectMarkup).toContain('data-graphic-kind="rect"');
    expect(noFillRectMarkup).toContain("graphic-glyph-hit-target");
    expect(noFillRectMarkup).toContain('data-graphic-hit-fill="true"');
    expect(noFillRectMarkup).toContain('fill="transparent"');
    expect(noFillRectMarkup).toContain('pointer-events="all"');

    const transparentFillRectDocument = applyGraphicObjectOpacityToSelection(
      applyGraphicObjectColorToSelection(noFillRectDocument, "fill", "#1d7f68"),
      "fillOpacity",
      0
    );
    const transparentFillRectMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: transparentFillRectDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(transparentFillRectMarkup).toContain('fill="#1d7f68"');
    expect(transparentFillRectMarkup).toContain('fill-opacity="0"');
    expect(transparentFillRectMarkup).toContain('data-graphic-hit-fill="true"');
    expect(transparentFillRectMarkup).toContain('pointer-events="all"');

    const lineDocument = insertNativeArtGraphicObject(
      createPhase4Document("Line Art Render"),
      { x: 260, y: 220 },
      "tool.art.line"
    );
    const lineMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: lineDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(lineMarkup).toContain('data-graphic-kind="path"');
    expect(lineMarkup).toContain('data-graphic-interaction-mode="path-edit"');
    expect(lineMarkup).toContain('data-graphic-path-handle="start"');
    expect(lineMarkup).toContain('data-graphic-path-handle="middle"');
    expect(lineMarkup).toContain('data-graphic-path-handle="end"');
    expect(lineMarkup).toContain("graphic-glyph-hit-target");
    expect(lineMarkup).toContain('pointer-events="stroke"');
    expect(lineMarkup).not.toContain('data-graphic-hit-fill="true"');
    expect(lineMarkup).not.toContain('data-graphic-corner-radius-handle="true"');
    expect(lineMarkup).not.toContain('data-art-transform-frame="true"');
    expect(lineMarkup).not.toContain("object-resize-handle");

    const pencilDocument = nativeFreehandStrokeDocument(
      createPhase4Document("Pencil Hit Render"),
      [
        { x: 220, y: 210, pressure: 0.4 },
        { x: 250, y: 230, pressure: 0.7 },
        { x: 285, y: 218, pressure: 0.5 }
      ],
      "tool.art.pencil"
    );
    const pencilMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: pencilDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(pencilMarkup).toContain("graphic-glyph-hit-target");
    expect(pencilMarkup).toContain('data-graphic-hit-fill="true"');

    const arrowDocument = insertNativeArtGraphicObject(
      createPhase4Document("Arrow Art Render"),
      { x: 260, y: 220 },
      "tool.art.arrow"
    );
    const arrowObjectId = arrowDocument.selection.objectIds[0] ?? "";
    const arrowMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: arrowDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(arrowMarkup).toContain(`id="graphic-marker-end-${arrowObjectId}"`);
    expect(arrowMarkup).toContain('data-graphic-marker="end"');
    expect(arrowMarkup).not.toContain("data-graphic-marker-connector");
    expect(arrowMarkup).not.toContain(`marker-end="url(#graphic-marker-end-${arrowObjectId})"`);
    expect(arrowMarkup).not.toContain('markerUnits="userSpaceOnUse"');
    const ellipseDocument = insertNativeArtGraphicObject(
      createPhase4Document("Ellipse Art Render"),
      { x: 260, y: 220 },
      "tool.art.circle"
    );
    const ellipseMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: ellipseDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(ellipseMarkup).toContain('data-graphic-kind="ellipse"');
    expect(ellipseMarkup).not.toContain('data-graphic-corner-radius-handle="true"');
    expect(mainWindowSource).toContain("planPageSvgRender(plannedDisplayPage, { directElectronMarkEditing })");
    expect(mainWindowSource).toContain('return object.type !== "molecule" || !isNativeMoleculeGraph(object);');
    expect(mainWindowSource).toContain('planNativeArtVisual(object, { coordinateSpace: "local" })');
    expect(mainWindowSource).toContain("left: pageScaledCssPx(plan.frameBounds.x)");
    expect(mainWindowSource).toContain('data-graphic-corner-radius-handle="true"');
    expect(mainWindowSource).toContain('setActiveGraphicTransformObjectId(objectId)');
    expect(mainWindowSource).not.toContain("setActiveArtPaintTarget(currentArtStyle.activePaintTarget)");
    expect(mainWindowSource).not.toContain("function graphicPathD(object: GraphicObject");
    expect(mainWindowSource).not.toContain("function documentObjectProjectedEllipseBounds");

    const rotated = applyPatch(document, {
      op: "updateObject",
      objectId: document.selection.objectIds[0] ?? "",
      changes: { rotation: 45 }
    });
    const rotatedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: rotated,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(rotatedMarkup).toMatch(/class="graphic-visual-shell"[^>]*data-art-z-rotation="45"[^>]*style="transform:rotate\(45deg\)"/);
    expect(rotatedMarkup).not.toMatch(/class="document-object document-object-overlay graphic-object"[^>]*transform:rotate\(45deg\)/);
    expect(rotatedMarkup).not.toContain("graphic-glyph-projected-shape");
    expect(rotatedMarkup).toContain("graphic-glyph-shape");
    expect(rotatedMarkup).toContain('data-object-type="graphic"');

    const sphere = insertNativeArtGraphicObject(
      createPhase4Document("Sphere Rotation"),
      { x: 160, y: 160 },
      "tool.art.circleGloss"
    );
    const rotatedSphere = applyPatch(sphere, {
      op: "updateObject",
      objectId: sphere.selection.objectIds[0] ?? "",
      changes: { rotation: 45 }
    });
    const rotatedSphereMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: rotatedSphere,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(rotatedSphereMarkup).not.toContain("graphic-glyph-projected-shape");
    expect(rotatedSphereMarkup).toMatch(/class="graphic-visual-shell"[^>]*data-art-z-rotation="45"[^>]*style="transform:rotate\(45deg\)"/);
    expect(rotatedSphereMarkup).not.toMatch(/class="document-object document-object-overlay graphic-object"[^>]*transform:rotate\(45deg\)/);
    expect(rotatedSphereMarkup).toContain(
      "left:calc(0px * var(--page-scale));top:calc(0px * var(--page-scale));width:calc(48px * var(--page-scale));height:calc(48px * var(--page-scale))"
    );
    expect(rotatedSphereMarkup).toContain('gradientUnits="userSpaceOnUse"');
    expect(rotatedSphereMarkup).not.toContain('gradientTransform="matrix(');
    expect(rotatedSphereMarkup).not.toContain('cx="34%"');
    expect(rotatedSphereMarkup).not.toContain('cy="28%"');
    expect(rotatedSphereMarkup).not.toContain("66.423");

    const tilted = applyDocumentObjectProjectedPlaneTilt(document, document.selection.objectIds[0] ?? "", 35, -20);
    const tiltedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: tilted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    expect(tiltedMarkup).toContain("graphic-glyph-projected-shape");
    expect(tiltedMarkup).not.toContain("graphic-glyph-shape");
    expect(tiltedMarkup).not.toContain("graphic-glyph-transform");
    expect(tiltedMarkup).not.toContain("perspective(");
    expect(appCss).toContain(".graphic-glyph-transform .graphic-glyph-stroke");
    expect(appCss).toContain("vector-effect: none;");
  });

  it("keeps graphic path handle edits immediate and rollback-free", () => {
    expect(mainWindowSource).toContain("const GRAPHIC_HANDLE_DRAG_THRESHOLD = 1");
    expect(mainWindowSource).toContain("workingDocument: selectedDocument");
    expect(mainWindowSource).toContain("drag.workingDocument");
    expect(mainWindowSource).toContain("drag.workingDocument = nextDocument");
    expect(mainWindowSource).not.toMatch(/clientPointDistance\(graphicPathEditDrag\.startPoint,\s*point\)\s*>=\s*OBJECT_DRAG_THRESHOLD/);
    expect(mainWindowSource).not.toMatch(/else\s*{\s*replacePresentDocument\(graphicPathEditDrag\.startDocument\);/);
  });

  it("renders native art paint plans in the editor glyph", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Art Paint Render"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          opacity: 0.75,
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 1,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1648ff", opacity: 0.5 }
            ]
          },
          strokePaint: {
            kind: "solid",
            color: "#1d7",
            opacity: 0.65
          },
          strokeWidth: 5,
          strokeLineCap: "square",
          strokeLineJoin: "bevel",
          strokeMiterLimit: 7
        }
      }
    }]);

    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: painted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain(`id="graphic-fill-${objectId}"`);
    expect(markup).toContain(`fill="url(#graphic-fill-${objectId})"`);
    expect(markup).toContain('stroke="#11dd77"');
    expect(markup).toContain('stroke-opacity="0.65"');
    expect(markup).toContain('stroke-width="5"');
    expect(markup).toContain('stroke-linecap="square"');
    expect(markup).toContain('stroke-linejoin="bevel"');
    expect(markup).toContain('stroke-miterlimit="7"');
    expect(markup).toContain('opacity="0.75"');
    expect(markup).toContain('gradientUnits="userSpaceOnUse"');
    expect(markup).toContain('stop-color="#1648ff"');
    expect(markup).toContain('stop-opacity="0.5"');
    expect(markup).toContain('data-graphic-gradient-control-layer="fill"');
    expect(markup).toContain('data-graphic-gradient-control-line="fill"');
    expect(markup).toContain('data-graphic-gradient-target="fill"');
    expect(markup).toContain('data-graphic-gradient-handle="start"');
    expect(markup).toContain('data-graphic-gradient-handle="end"');
    expect(markup).toContain('data-graphic-interaction-mode="gradient-edit"');
    expect(markup).not.toContain('data-art-transform-frame="true"');
    expect(markup).not.toContain('id="graphic-gloss-');
  });

  it("renders radial gradient direct-edit handles without art transform chrome", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Radial Gradient Handles"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          fillColor: "#1d7f68",
          fillMode: "solid",
          fillPaint: {
            kind: "radial-gradient",
            units: "object",
            cx: 0.45,
            cy: 0.55,
            r: 0.5,
            fx: 0.25,
            fy: 0.3,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          }
        }
      }
    }]);

    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: painted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-graphic-gradient-control-layer="fill"');
    expect(markup).toContain('data-graphic-gradient-radius-ring="fill"');
    expect(markup).toContain('data-graphic-gradient-radius-line="fill"');
    expect(markup).toContain('data-graphic-gradient-focus-line="fill"');
    expect(markup).toContain('data-graphic-gradient-handle="center"');
    expect(markup).toContain('data-graphic-gradient-handle="radius"');
    expect(markup).toContain('data-graphic-gradient-handle="focus"');
    expect(markup).toContain('data-graphic-interaction-mode="gradient-edit"');
    expect(markup).not.toContain('data-art-transform-frame="true"');
  });

  it("renders molecule fill gradient handles instead of molecule transform chrome", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Molecule Gradient Handles"),
      { x: 300, y: 300 },
      "benzene"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          fillColor: "#1d7f68",
          fillMode: "solid",
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 1,
            stops: [
              { offset: 0, color: "#1d7f68" },
              { offset: 1, color: "#ffffff" }
            ]
          }
        }
      }
    }]);

    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: painted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-graphic-gradient-control-layer="fill"');
    expect(markup).toContain('data-graphic-gradient-control-line="fill"');
    expect(markup).toContain('data-graphic-gradient-target="fill"');
    expect(markup).toContain('data-graphic-gradient-handle="start"');
    expect(markup).toContain('data-graphic-gradient-handle="end"');
    expect(markup).toContain('data-graphic-interaction-mode="gradient-edit"');
    expect(markup).not.toContain('data-molecule-transform-frame=');
  });

  it("renders gradient handles for closed complex path graphics instead of path-node chrome", () => {
    const document = nativePolylinePathDocument(
      createPhase4Document("Complex Path Gradient Handles"),
      [
        { x: 260, y: 230 },
        { x: 420, y: 360 },
        { x: 260, y: 350 },
        { x: 410, y: 215 },
        { x: 340, y: 420 }
      ],
      "tool.art.polyline",
      { closed: true }
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 1,
            stops: [
              { offset: 0, color: "#c86d6d" },
              { offset: 1, color: "#f3d7d7" }
            ]
          },
          strokePaint: { kind: "solid", color: "#111111", opacity: 1 }
        }
      }
    }]);

    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: painted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain(`fill="url(#graphic-fill-${objectId})"`);
    expect(markup).toContain('data-graphic-gradient-control-layer="fill"');
    expect(markup).toContain('data-graphic-gradient-control-line="fill"');
    expect(markup).toContain('data-graphic-gradient-handle="start"');
    expect(markup).toContain('data-graphic-gradient-handle="end"');
    expect(markup).toContain('data-graphic-interaction-mode="gradient-edit"');
    expect(markup).not.toContain('data-graphic-interaction-mode="path-edit"');
    expect(markup).not.toContain('data-graphic-path-node-index=');
    expect(markup).not.toContain('data-art-transform-frame="true"');
  });

  it("preserves gradient paints in native art drag preview proxies", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Art Gradient Drag Preview"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          fillPaint: {
            kind: "radial-gradient",
            units: "object",
            cx: 0.5,
            cy: 0.5,
            r: 0.72,
            fx: 0.25,
            fy: 0.2,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          },
          strokePaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 0,
            stops: [
              { offset: 0, color: "#1648ff" },
              { offset: 1, color: "#d12b2b", opacity: 0.5 }
            ]
          },
          strokeWidth: 5
        }
      }
    }]);
    const object = painted.pages[0].objects.find((candidate): candidate is GraphicObject =>
      candidate.type === "graphic" && candidate.id === objectId
    );
    if (!object) {
      throw new Error("Expected gradient art object.");
    }

    const preview = graphicArtTransformPreviewSvgDataUrl(object);
    expect(preview).toBeDefined();
    const previewSvg = decodeURIComponent(preview?.imageUrl.split(",", 2)[1] ?? "");
    expect(previewSvg).toContain(`<radialGradient id="preview-fill-${objectId}"`);
    expect(previewSvg).toContain(`<linearGradient id="preview-stroke-${objectId}"`);
    expect(previewSvg).toContain(`fill="url(#preview-fill-${objectId})"`);
    expect(previewSvg).toContain(`stroke="url(#preview-stroke-${objectId})"`);
    expect(previewSvg).toContain('stop-color="#1d7f68"');
    expect(previewSvg).toContain('stop-color="#d12b2b"');
    expect(previewSvg).toContain('stop-opacity="0.5"');

    const glossDocument = insertNativeArtGraphicObject(
      createPhase4Document("Art Gloss Drag Preview"),
      { x: 220, y: 180 },
      "tool.art.roundedRectGloss"
    );
    const glossObject = glossDocument.pages[0].objects.find((candidate): candidate is GraphicObject =>
      candidate.type === "graphic" && candidate.id === (glossDocument.selection.objectIds[0] ?? "")
    );
    if (!glossObject) {
      throw new Error("Expected gloss art object.");
    }

    const glossPreview = graphicArtTransformPreviewSvgDataUrl(glossObject);
    expect(glossPreview).toBeDefined();
    const glossPreviewSvg = decodeURIComponent(glossPreview?.imageUrl.split(",", 2)[1] ?? "");
    expect(glossPreviewSvg).toContain(`<radialGradient id="preview-gloss-${glossObject.id}"`);
    expect(glossPreviewSvg).toContain(`fill="url(#preview-gloss-${glossObject.id})"`);
  });

  it("hides molecule transform handles when the bond tool is active", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Bond Tool Selection Chrome"), { x: 200, y: 220 });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialActiveToolCommandId: "tool.bond",
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-active-tool-kind="bond"');
    expect(markup).toContain("native-single-bond");
    expect(markup).not.toContain("native-molecule-selection-blob");
    expect(markup).not.toContain('data-selection-rotate-handle="true"');
    expect(markup).not.toContain('data-selection-tilt3d-handle="true"');
    expect(markup).not.toContain("data-object-resize-corner");
  });

  it("keeps lasso selected objects highlighted with resize chrome as privileged targets", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Lasso Tool Selection Chrome"), { x: 200, y: 220 });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialActiveToolCommandId: "tool.lasso",
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-active-tool="tool.lasso"');
    expect(markup).toContain('data-active-tool-kind="selection"');
    expect(markup).toContain("native-molecule-selection-blob");
    expect(markup).toContain('data-whole-molecule-selection="true"');
    expect(markup).not.toContain('data-selection-rotate-handle="true"');
    expect(markup).not.toContain('data-selection-tilt3d-handle="true"');
    expect(markup.match(/data-object-resize-corner=/g) ?? []).toHaveLength(4);
  });

  it("keeps selected labeled atoms visibly highlighted above label backgrounds", () => {
    const carbon = insertNativeSingleBondMolecule(createPhase4Document("Labeled Atom Highlight"), { x: 200, y: 220 });
    const oxygen = applyNativeAtomElementTarget(carbon, {
      objectId: carbon.selection.objectIds[0] ?? "",
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }, "O");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: oxygen,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    // The label's paper knockout is now a paint-order stroke on the label group (not a separate
    // background rect); the selection highlight must still paint above that group so it reads.
    const labelGroupIndex = markup.indexOf('class="native-atom-label"');
    const selectionBlobIndex = markup.indexOf("native-molecule-selection-blob");
    const labelTextIndex = markup.indexOf('data-atom-label="OH"');

    expect(markup).toContain('data-atom-label="OH"');
    expect(markup).toContain('data-selected-atom-id="atom_002"');
    expect(labelGroupIndex).toBeGreaterThan(-1);
    expect(selectionBlobIndex).toBeGreaterThan(labelGroupIndex);
    expect(labelTextIndex).toBeGreaterThan(-1);
  });

  it("does not render native bond selection connectors for unselected molecules", () => {
    const selectedDocument = insertNativeSingleBondMolecule(createPhase4Document("Unselected Bond Render"), { x: 200, y: 220 });
    const document = applyPatch(selectedDocument, {
      op: "setSelection",
      pageId: selectedDocument.pages[0].id,
      objectIds: []
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("native-single-bond");
    expect(markup).not.toContain("native-molecule-selection-blob");
    expect(markup).not.toContain('data-selection-blob="true"');
    expect(markup).not.toContain("native-bond-selection-connector");
    expect(markup).not.toContain('data-bond-selection-connectors="true"');
    expect(markup).not.toContain('data-selection-rotate-handle="true"');
    expect(markup).not.toContain('data-selection-tilt3d-handle="true"');
    expect(markup).not.toContain("data-molecule-transform-frame");
    expect(markup).not.toContain("data-object-resize-corner");
  });

  it("does not treat stale native molecule fragment targets as visible selections", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Stale Native Part"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected native molecule fixture.");
    }

    expect(nativeMoleculeSelectionHasVisibleTargets(molecule, false, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "missing_bond"
    })).toBe(false);
    expect(nativeMoleculeSelectionHasVisibleTargets(molecule, false, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001"
    })).toBe(true);
  });

  it("renders selected text objects with resize handles while rotate is Shift-gated", () => {
    const document = insertNativeTextObject(
      createPhase4Document("Text Box Render"),
      { x: 160, y: 180 },
      "reaction note"
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("text-object");
    expect(markup).toContain('data-text-sizing-mode="auto"');
    expect(markup).toContain('data-text-resize-edge="left"');
    expect(markup).toContain('data-text-resize-edge="right"');
    expect(markup).toContain('data-text-resize-edge="top"');
    expect(markup).toContain('data-text-resize-edge="bottom"');
    expect(markup).not.toContain('aria-label="Rotate selected text box"');
    expect(markup).not.toContain('data-selection-rotate-handle="true"');
    expect(markup).not.toContain('data-rotate-icon="double-headed"');
    expect(markup).not.toContain('data-selection-tilt3d-handle="true"');
    expect(markup).toContain("reaction note");
  });

  it("renders native text object script spans", () => {
    const document = insertNativeTextObject(
      createPhase4Document("Text Script Render"),
      { x: 160, y: 180 },
      "x2"
    );
    const textObject = document.pages[0].objects.find((object) => object.type === "text");
    if (!textObject) {
      throw new Error("Expected inserted text object.");
    }
    const scripted = applyPatch(document, {
      op: "updateObject",
      objectId: textObject.id,
      changes: {
        spans: [
          { text: "x", script: "normal", style: {} },
          { text: "2", script: "superscript", style: { color: "#b3261e" } }
        ]
      }
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: scripted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-object-type="text"');
    expect(markup).toContain('font-size="12.96px"');
    expect(markup).not.toContain('baseline-shift="super"');
    expect(markup).toContain('fill="#b3261e"');
  });

  it("renders native molecule part colors for selected-style atom labels and bonds", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Molecule Part Color Render"),
      { x: 220, y: 240 }
    );
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const atomId = molecule?.atoms[0]?.id;
    const bondId = molecule?.bonds[0]?.id;
    if (!molecule || !atomId || !bondId) {
      throw new Error("Expected native molecule fixture.");
    }
    const nitrogen = applyNativeAtomElementTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId,
      distanceToPointer: 0
    }, "N");
    const colored = applyPatch(nitrogen, {
      op: "updateObject",
      objectId: molecule.id,
      changes: {
        style: {
          ...molecule.style,
          atomLabelColors: { [atomId]: "#c75c12" },
          bondColors: { [bondId]: "#b3261e" }
        }
      }
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: colored,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('stroke="#b3261e"');
    expect(markup).toContain('fill="#c75c12"');
    // The first atom's bond leaves to its right, so its hydrogens lead the label.
    expect(markup).toContain('data-atom-label="H2N"');
    expect(appCss).not.toMatch(/\\.native-bond-line\\s*{[^}]*stroke\\s*:/);
    expect(appCss).not.toMatch(/\\.native-atom-label\\s*{[^}]*fill\\s*:/);
  });

  it("renders native styled bonds and template molecules on the ChemDraft canvas", () => {
    const wedgeDocument = insertNativeSingleBondMolecule(
      createPhase4Document("Styled Bond Render"),
      { x: 200, y: 220 },
      { bondStyle: "wedge" }
    );
    const document = insertNativeTemplateMolecule(wedgeDocument, { x: 360, y: 260 }, "benzene");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("<polygon");
    expect(markup).toContain('data-bond-style="wedge"');
    expect(markup).toContain('data-atom-count="6"');
    expect(markup).toContain('data-bond-count="6"');
    expect(markup).toContain("bond_001:double");
    expect(markup).toContain("native-molecule-ring-hit-target");
    expect(markup).toContain('data-ring-hit-key="');
    const ringHitIndex = markup.indexOf("native-molecule-ring-hit-target");
    expect(markup.indexOf("native-bond-hit-target", ringHitIndex)).toBeGreaterThan(ringHitIndex);
  });

  it("renders invalid-valence markers for over-coordinated native atoms", () => {
    const growFromAtom = (document: ReturnType<typeof insertNativeSingleBondMolecule>, atomId: string, angleDegrees: number) => {
      const molecule = document.pages[0].objects[0];
      if (molecule.type !== "molecule") {
        throw new Error("Expected molecule fixture.");
      }
      const atom = molecule.atoms.find((candidate) => candidate.id === atomId);
      if (!atom) {
        throw new Error(`Expected atom "${atomId}".`);
      }

      const steerDistance = nativeAtomHitRadiusPx * 0.65;
      return applySingleBondToolAtPoint(document, {
        x: atom.x + Math.cos(angleDegrees * Math.PI / 180) * steerDistance,
        y: atom.y + Math.sin(angleDegrees * Math.PI / 180) * steerDistance
      });
    };
    const overValent = [-120, 120, 180, 0].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Invalid Carbon Render"), { x: 300, y: 300 })
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: overValent,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-invalid-atom-ids="atom_001"');
    expect(markup).toContain("native-atom-invalid-marker");
    expect(markup).toContain('data-invalid-atom-id="atom_001"');
  });

  it("renders bonded non-carbon atom labels from native molecule state", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Oxygen Render"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }
    const oxygen = applyNativeAtomElementTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }, "O");
    // Drawn atoms show their implicit hydrogens by default (`atomLabelHideImplicitHydrogens`
    // is false in the default style; literalness is per-atom via `labelLiteral`, and the
    // hotkey relabel above clears it). Pin the style on the object so the multi-run "OH"
    // label path stays exercised.
    const updated = applyPatch(oxygen, {
      op: "updateObject",
      objectId: molecule.id,
      changes: { style: { ...molecule.style, atomLabelHideImplicitHydrogens: false } }
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: updated,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-structure="CO"');
    // Bonds end a margin short of a label's ink, so a heteroatom label draws no paper knockout of its
    // own: no stroked halo copy under the fill copy unless the user set a label background.
    expect(markup).not.toContain('class="native-atom-label-halo"');
    expect(markup).toContain('class="native-atom-label-run"');
    expect(markup).toContain('font-family="Arial, Helvetica, sans-serif"');
    expect(markup).toContain('data-atom-label="OH"');
    expect(markup).toContain('data-atom-label-run="normal"');
    expect(markup).toContain(">OH</text>");
    expect(markup).not.toContain(">C</text>");
  });

  it("renders explicit quaternary ammonium charge as a compact affix without an invalid marker", () => {
    const ammoniumMolecule = {
      id: "mol_ammonium",
      type: "molecule",
      x: 120,
      y: 120,
      width: 180,
      height: 180,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "C[N+](C)(C)C",
      atoms: [
        { id: "atom_n", element: "N", x: 200, y: 200, formalCharge: 1 },
        { id: "atom_left", element: "C", x: 140, y: 200, formalCharge: 0 },
        { id: "atom_up", element: "C", x: 205, y: 140, formalCharge: 0 },
        { id: "atom_down", element: "C", x: 170, y: 250, formalCharge: 0 },
        { id: "atom_right", element: "C", x: 260, y: 230, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_left", toAtomId: "atom_n", order: "single" },
        { id: "bond_up", fromAtomId: "atom_n", toAtomId: "atom_up", order: "single" },
        { id: "bond_down", fromAtomId: "atom_n", toAtomId: "atom_down", order: "single" },
        { id: "bond_right", fromAtomId: "atom_n", toAtomId: "atom_right", order: "single" }
      ],
      chemistry: {
        formula: "C4H12N",
        atomCount: 5,
        bondCount: 4,
        totalCharge: 1,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatch(
      createPhase4Document("Ammonium Render"),
      { op: "addObject", pageId: "page_001", object: ammoniumMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const nLabelMarkup = markup.match(/<g [^>]*class="native-atom-label"[^>]*data-atom-label="N\+"[\s\S]*?<\/g>/)?.[0] ?? "";
    const leftBondMarkup = markup.match(/<line class="native-bond-line native-bond-single" data-bond-id="bond_left"[^>]*>/)?.[0] ?? "";
    const rightBondMarkup = markup.match(/<line class="native-bond-line native-bond-single" data-bond-id="bond_right"[^>]*>/)?.[0] ?? "";

    expect(markup).toContain('data-atom-label="N+"');
    expect(nLabelMarkup).toContain('data-atom-label-run="normal"');
    expect(nLabelMarkup).toContain('text-anchor="middle">N</text>');
    expect(nLabelMarkup).toContain('data-atom-label-run="charge"');
    // A charge sign on an atom label is 0.75 em of the label size (15 x 0.75); isotopes stay at 0.88.
    expect(nLabelMarkup).toContain('font-size="11.25"');
    expect(nLabelMarkup).toContain(">+</text>");
    expect(markup).not.toContain("native-atom-invalid-marker");
    expect(markup).not.toContain("native-atom-invalid-ring");
    expect(leftBondMarkup).not.toContain('x2="80"');
    expect(rightBondMarkup).not.toContain('x1="80"');
  });

  it("marks neutral hypervalent nitrogen invalid instead of auto-placing a charge", () => {
    const neutralNitrogenMolecule = {
      id: "mol_neutral_hypervalent_n",
      type: "molecule",
      x: 120,
      y: 120,
      width: 180,
      height: 180,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "CN(C)(C)C",
      atoms: [
        { id: "atom_n", element: "N", x: 200, y: 200, formalCharge: 0 },
        { id: "atom_left", element: "C", x: 140, y: 200, formalCharge: 0 },
        { id: "atom_up", element: "C", x: 205, y: 140, formalCharge: 0 },
        { id: "atom_down", element: "C", x: 170, y: 250, formalCharge: 0 },
        { id: "atom_right", element: "C", x: 260, y: 230, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_left", toAtomId: "atom_n", order: "single" },
        { id: "bond_up", fromAtomId: "atom_n", toAtomId: "atom_up", order: "single" },
        { id: "bond_down", fromAtomId: "atom_n", toAtomId: "atom_down", order: "single" },
        { id: "bond_right", fromAtomId: "atom_n", toAtomId: "atom_right", order: "single" }
      ],
      chemistry: {
        formula: "C4H12N",
        atomCount: 5,
        bondCount: 4,
        totalCharge: 0,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatch(
      createPhase4Document("Neutral Hypervalent Nitrogen Render"),
      { op: "addObject", pageId: "page_001", object: neutralNitrogenMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-atom-label="N"');
    expect(markup).not.toContain('data-atom-label="N+"');
    expect(markup).toContain('data-invalid-atom-ids="atom_n"');
    expect(markup).toContain('data-invalid-atom-id="atom_n"');
  });

  it("renders movable charge marks as valence-resolution objects only while close to the atom", () => {
    const neutralNitrogenMolecule = {
      id: "mol_charge_resolution",
      type: "molecule",
      x: 120,
      y: 120,
      width: 180,
      height: 180,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "CN(C)(C)C",
      atoms: [
        { id: "atom_n", element: "N", x: 200, y: 200, formalCharge: 0 },
        { id: "atom_left", element: "C", x: 140, y: 200, formalCharge: 0 },
        { id: "atom_up", element: "C", x: 205, y: 140, formalCharge: 0 },
        { id: "atom_down", element: "C", x: 170, y: 250, formalCharge: 0 },
        { id: "atom_right", element: "C", x: 260, y: 230, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_left", toAtomId: "atom_n", order: "single" },
        { id: "bond_up", fromAtomId: "atom_n", toAtomId: "atom_up", order: "single" },
        { id: "bond_down", fromAtomId: "atom_n", toAtomId: "atom_down", order: "single" },
        { id: "bond_right", fromAtomId: "atom_n", toAtomId: "atom_right", order: "single" }
      ],
      chemistry: {
        formula: "C4H12N",
        atomCount: 5,
        bondCount: 4,
        totalCharge: 0,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const chargeMark = {
      id: "charge_001",
      type: "electron-mark",
      x: 202,
      y: 180,
      width: 18,
      height: 18,
      rotation: 0,
      style: { source: "test-charge" },
      markKind: "charge",
      anchor: { kind: "point", point: { x: 211, y: 189 } },
      charge: 1
    } satisfies DocumentObject;
    const document = applyPatch(
      createPhase4Document("Charge Resolution Render"),
      { op: "addObject", pageId: "page_001", object: neutralNitrogenMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const withCharge = applyPatch(
      document,
      { op: "addObject", pageId: "page_001", object: chargeMark },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const resolvedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: withCharge,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const movedAway = applyPatch(
      withCharge,
      { op: "moveObject", objectId: "charge_001", x: 420, y: 360 },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const unresolvedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: movedAway,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(resolvedMarkup).toContain("charge-mark-object");
    expect(resolvedMarkup).toContain('data-charge="1"');
    expect(resolvedMarkup).toContain('data-resolved-charge-atom-ids="atom_n"');
    expect(resolvedMarkup).not.toContain("native-atom-invalid-marker");
    expect(unresolvedMarkup).not.toContain('data-resolved-charge-atom-ids="atom_n"');
    expect(unresolvedMarkup).toContain('data-invalid-atom-id="atom_n"');
  });

  it("labels multi-magnitude charge marks with their real charge for assistive tech", () => {
    // The overlay used to clamp any charge to ±1, so a mark drawn as "2+" carried
    // data-charge="1" and announced "Positive charge". It now reports sign × magnitude, matching
    // the layout-engine charge fragment that draws the numeral.
    const dication = {
      id: "charge_double",
      type: "electron-mark",
      x: 260,
      y: 180,
      width: 18,
      height: 18,
      rotation: 0,
      style: { source: "test-charge" },
      markKind: "charge",
      anchor: { kind: "point", point: { x: 269, y: 189 } },
      charge: 2
    } satisfies DocumentObject;
    const trianion = {
      ...dication,
      id: "charge_triple_minus",
      anchor: { kind: "point", point: { x: 320, y: 189 } },
      x: 311,
      charge: -3
    } satisfies DocumentObject;
    const document = applyPatches(
      createPhase4Document("Charge Mark Labels"),
      [
        { op: "addObject", pageId: "page_001", object: dication },
        { op: "addObject", pageId: "page_001", object: trianion }
      ],
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-charge="2"');
    expect(markup).toContain('aria-label="Positive charge 2+"');
    expect(markup).toContain('data-charge="-3"');
    expect(markup).toContain('aria-label="Negative charge 3-"');
    // A ±1 mark keeps the plain label (no numeral, matching the drawn glyph).
    expect(markup).not.toContain('aria-label="Positive charge 1+"');
  });

  it("stress-renders charged and hydrogen-count atom labels without recentering the element glyph", () => {
    const labelStressMolecule = {
      id: "mol_label_stress",
      type: "molecule",
      x: 100,
      y: 100,
      width: 520,
      height: 360,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "[B-]([C])([C])([C])[C].[N+]([C])([C])([C])[C].[O+]([C])([C])[C].[CH3-].[OH3+]",
      atoms: [
        { id: "atom_b", element: "B", x: 180, y: 180, formalCharge: -1 },
        { id: "atom_b1", element: "C", x: 130, y: 180, formalCharge: 0 },
        { id: "atom_b2", element: "C", x: 185, y: 130, formalCharge: 0 },
        { id: "atom_b3", element: "C", x: 150, y: 220, formalCharge: 0 },
        { id: "atom_b4", element: "C", x: 235, y: 205, formalCharge: 0 },
        { id: "atom_n", element: "N", x: 330, y: 180, formalCharge: 1 },
        { id: "atom_n1", element: "C", x: 280, y: 180, formalCharge: 0 },
        { id: "atom_n2", element: "C", x: 335, y: 130, formalCharge: 0 },
        { id: "atom_n3", element: "C", x: 300, y: 220, formalCharge: 0 },
        { id: "atom_n4", element: "C", x: 385, y: 205, formalCharge: 0 },
        { id: "atom_o", element: "O", x: 470, y: 180, formalCharge: 1 },
        { id: "atom_o1", element: "C", x: 430, y: 180, formalCharge: 0 },
        { id: "atom_o2", element: "C", x: 485, y: 135, formalCharge: 0 },
        { id: "atom_o3", element: "C", x: 500, y: 220, formalCharge: 0 },
        // Arbitrary typed labels (not element symbols): they render literally with the
        // charge affix appended, covering the subscript-digit run without implicit H.
        { id: "atom_ch4", element: "CH3", x: 230, y: 300, formalCharge: -1 },
        { id: "atom_oh2", element: "OH3", x: 360, y: 300, formalCharge: 1 }
      ],
      bonds: [
        { id: "bond_b1", fromAtomId: "atom_b", toAtomId: "atom_b1", order: "single" },
        { id: "bond_b2", fromAtomId: "atom_b", toAtomId: "atom_b2", order: "single" },
        { id: "bond_b3", fromAtomId: "atom_b", toAtomId: "atom_b3", order: "single" },
        { id: "bond_b4", fromAtomId: "atom_b", toAtomId: "atom_b4", order: "single" },
        { id: "bond_n1", fromAtomId: "atom_n", toAtomId: "atom_n1", order: "single" },
        { id: "bond_n2", fromAtomId: "atom_n", toAtomId: "atom_n2", order: "single" },
        { id: "bond_n3", fromAtomId: "atom_n", toAtomId: "atom_n3", order: "single" },
        { id: "bond_n4", fromAtomId: "atom_n", toAtomId: "atom_n4", order: "single" },
        { id: "bond_o1", fromAtomId: "atom_o", toAtomId: "atom_o1", order: "single" },
        { id: "bond_o2", fromAtomId: "atom_o", toAtomId: "atom_o2", order: "single" },
        { id: "bond_o3", fromAtomId: "atom_o", toAtomId: "atom_o3", order: "single" }
      ],
      chemistry: {
        formula: "BNO",
        atomCount: 16,
        bondCount: 11,
        totalCharge: 1,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatch(
      createPhase4Document("Label Stress Render"),
      { op: "addObject", pageId: "page_001", object: labelStressMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    for (const label of ["B-", "N+", "O+", "CH3-", "OH3+"]) {
      expect(markup).toContain(`data-atom-label="${label}"`);
    }
    expect(markup.match(/data-atom-label-run="charge"/g) ?? []).toHaveLength(5);
    expect(markup.match(/data-atom-label-run="subscript"/g) ?? []).toHaveLength(2);
    expect(markup.match(/text-anchor="middle">[BNO]<\/text>/g) ?? []).toHaveLength(3);
    expect(markup).not.toContain("native-atom-invalid-marker");
  });

  it("renders implicit methane labels after deleting a central native carbon", () => {
    const growFromAtom = (document: ReturnType<typeof insertNativeSingleBondMolecule>, atomId: string, angleDegrees: number) => {
      const molecule = document.pages[0].objects[0];
      if (molecule.type !== "molecule") {
        throw new Error("Expected molecule fixture.");
      }
      const atom = molecule.atoms.find((candidate) => candidate.id === atomId);
      if (!atom) {
        throw new Error(`Expected atom "${atomId}".`);
      }

      const steerDistance = nativeAtomHitRadiusPx * 0.65;
      return applySingleBondToolAtPoint(document, {
        x: atom.x + Math.cos(angleDegrees * Math.PI / 180) * steerDistance,
        y: atom.y + Math.sin(angleDegrees * Math.PI / 180) * steerDistance
      });
    };
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Methane Labels"), { x: 300, y: 300 })
    );
    const molecule = neopentane.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected neopentane molecule fixture.");
    }
    const deleted = applyNativeMoleculeDeleteTarget(neopentane, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: deleted,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    // Orphaned DRAWN carbons keep the skeletal convention: four implicit methanes, no
    // valence badges — only text-typed literal atoms can be invalid.
    expect(markup.match(/data-atom-label="CH4"/g) ?? []).toHaveLength(4);
    expect(markup).not.toContain("native-atom-invalid-marker");
    expect(markup).toContain('data-structure="C.C.C.C"');
    expect(markup).toContain("Molecule C4H16");
    expect(markup).not.toContain("native-bond-line");
  });

  it("renders explicit hydrogen atom labels from native molecule state", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Hydrogen Render"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }
    const sourceAtom = molecule.atoms.find((atom) => atom.id === "atom_001");
    if (!sourceAtom) {
      throw new Error("Expected source atom.");
    }
    const withHydrogenBond = applyFreeformSingleBondToolAtPoint(
      document,
      molecule.id,
      "atom_001",
      { x: sourceAtom.x - nativeBondLengthPx * 0.7, y: sourceAtom.y },
      { forceCustomLength: true }
    );
    const hydrogenMolecule = withHydrogenBond.pages[0].objects[0];
    if (hydrogenMolecule.type !== "molecule") {
      throw new Error("Expected hydrogen molecule fixture.");
    }
    const hydrogenAtomId = hydrogenMolecule.atoms.at(-1)?.id;
    if (!hydrogenAtomId) {
      throw new Error("Expected explicit hydrogen atom.");
    }
    const updated = applyNativeAtomElementTarget(withHydrogenBond, {
      objectId: hydrogenMolecule.id,
      kind: "atom",
      atomId: hydrogenAtomId,
      distanceToPointer: 0
    }, "H");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: updated,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain('data-atom-label="H"');
    expect(markup).toContain('data-atom-label-run="normal"');
    expect(markup).toContain(">H</text>");
    expect(markup).toContain('data-atom-count="3"');
  });

  it("keeps the narrow Ketcher host closed for document selection alone", () => {
    const blankMarkup = renderToStaticMarkup(
      createElement(MainWindow, { initialPaletteMode: "hidden", nativePalette: true })
    );
    const document = insertNativeSingleBondMolecule(createPhase4Document("Ketcher Host"), { x: 200, y: 220 });
    const selectedMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(blankMarkup).not.toContain("ketcher-editor-host");
    expect(selectedMarkup).not.toContain("ketcher-editor-host");
    expect(selectedMarkup).not.toContain("Loading Ketcher molecule editor");
  });

  it("keeps molecule-editor activation out of selection clicks", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Active Molecule"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    const label = {
      id: "label_001",
      type: "text",
      x: 120,
      y: 120,
      width: 80,
      height: 24,
      rotation: 0,
      style: {},
      text: "Label",
      spans: []
    } satisfies DocumentObject;

    expect(shouldActivateDocumentObject(molecule, "bond")).toBe(false);
    expect(shouldActivateDocumentObject(molecule, "selection")).toBe(true);
    expect(shouldActivateDocumentObject(label, "bond")).toBe(false);
    expect(shouldActivateDocumentObject(label, "selection")).toBe(true);
    expect(shouldOpenMoleculeEditorFromObjectClick(molecule, "selection", 1)).toBe(false);
    expect(shouldOpenMoleculeEditorFromObjectClick(molecule, "selection", 2)).toBe(false);
    expect(shouldOpenMoleculeEditorFromObjectClick(molecule, "bond", 2)).toBe(false);
    expect(shouldOpenMoleculeEditorFromObjectClick(label, "selection", 2)).toBe(false);
  });

  it("resolves selected native atom and bond parts into command targets", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Selected Part Target"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }

    expect(nativeDeleteTargetFromSelectionPart(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002"
    })).toEqual({
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    });
    expect(nativeDeleteTargetFromSelectionPart(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001"
    })).toEqual({
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    });
    expect(nativeDeleteTargetFromSelectionPart(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "missing_atom"
    })).toBeUndefined();
  });

  it("routes Delete through EVERY selected native molecule part before whole-object deletion", () => {
    // Phase 7: Delete removes all selected parts across molecules, not just the primary slot, in one
    // builder call over every selected target (which marks go is decided once, on the starting page).
    expect(mainWindowSource).toContain("applyNativeMoleculePartDeleteTargets(currentDocument, selectedDeleteTargets)");
    // A lasso fragment or a genuine multi-molecule selection takes precedence over a hovered
    // atom/bond; a lone atom/bond part still defers to the hovered target.
    expect(mainWindowSource.indexOf("const selectionTakesPrecedence = selectedDeleteTargets.length > 1"))
      .toBeLessThan(mainWindowSource.indexOf("const target = selectionTakesPrecedence ? undefined : hoveredNativeDeleteTargetRef.current"));
    expect(mainWindowSource).toContain("Deleted selected molecule fragment");
  });

  it("keeps whole selected native molecule drags ahead of atom and bond part drags", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Whole Molecule Drag Intent"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }
    const atomHit = {
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const bondHit = {
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    } as const;

    expect(nativeMoleculeSelectionDragIntent(document, molecule.id, undefined, atomHit)).toEqual({ kind: "whole-object" });
    expect(nativeMoleculeSelectionDragIntent(document, molecule.id, undefined, bondHit)).toEqual({ kind: "whole-object" });
    expect(nativeMoleculeSelectionDragIntent(document, molecule.id, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001"
    }, atomHit)).toEqual({
      kind: "native-part",
      target: {
        objectId: molecule.id,
        kind: "atom",
        atomId: "atom_001"
      }
    });
  });

  it("selects a native molecule ring from an interior point", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Ring Interior Hit"), { x: 300, y: 300 }, "benzene");
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected native molecule fixture.");
    }

    const ring = nativeMoleculeRings(molecule)[0];
    if (!ring) {
      throw new Error("Expected benzene ring.");
    }

    expect(nativeMoleculeRingSelectionFromPoint(molecule, ring.center)).toEqual({
      objectId: molecule.id,
      kind: "ring",
      ringKey: ring.ringKey,
      atomIds: ring.atomIds,
      bondIds: ring.bondIds
    });
    expect(nativeMoleculeRingSelectionFromPoint(molecule, {
      x: molecule.x + molecule.width + 16,
      y: molecule.y + molecule.height + 16
    })).toBeUndefined();
  });

  it("lets existing charge marks move while charge tools stay active", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Charge Drag"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    const chargeMark = {
      id: "charge_001",
      type: "electron-mark",
      x: 240,
      y: 180,
      width: 18,
      height: 18,
      rotation: 0,
      style: {},
      markKind: "charge",
      anchor: { kind: "point", point: { x: 249, y: 189 } },
      charge: 1
    } satisfies DocumentObject;

    expect(shouldDragDocumentObject(chargeMark, "charge")).toBe(true);
    expect(shouldDragDocumentObject(chargeMark, "selection")).toBe(true);
    expect(shouldDragDocumentObject(molecule, "charge")).toBe(false);
    expect(shouldDragDocumentObject(chargeMark, "bond")).toBe(false);
  });

  it("renders connected native molecule graphs from one document object", () => {
    const initial = insertNativeSingleBondMolecule(createPhase4Document("Connected Render"), { x: 200, y: 220 });
    const initialMolecule = initial.pages[0].objects[0];
    if (initialMolecule.type !== "molecule") {
      throw new Error("Expected native molecule fixture.");
    }
    const terminalAtom = initialMolecule.atoms.find((atom) => atom.id === "atom_002");
    if (!terminalAtom) {
      throw new Error("Expected terminal atom.");
    }
    const document = applySingleBondToolAtPoint(initial, {
      x: terminalAtom.x + nativeAtomHitRadiusPx * 0.65,
      y: terminalAtom.y
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain("native-carbon-chain");
    expect(markup).toContain('data-structure="CCC"');
    expect(markup).toContain('data-atom-count="3"');
    expect(markup).toContain('data-bond-count="2"');
    expect((markup.match(/native-bond-line/g) ?? []).length).toBe(2);
    expect(document.pages[0].objects).toHaveLength(1);
  });

  it("renders a renamed visible CDXML file as the same horizontal seven-carbon structure", () => {
    const opened = openNativeDocument(sevenCarbonVisibleCdxml);
    if (!opened.document) {
      throw new Error(`Expected visible CDXML import, got warnings: ${opened.warnings.map((item) => item.code).join(", ")}`);
    }
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: opened.document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const firstBondMarkup =
      markup.match(/<line class="native-bond-line native-bond-single" data-bond-id="bond_001"[^>]*>/)?.[0] ?? "";
    const branchBondMarkup =
      markup.match(/<line class="native-bond-line native-bond-single" data-bond-id="bond_006"[^>]*>/)?.[0] ?? "";

    expect(opened.source).toBe("external-cdxml");
    expect(markup).toContain('data-atom-count="7"');
    expect(markup).toContain('data-bond-count="6"');
    expect((markup.match(/native-bond-line/g) ?? []).length).toBe(6);
    // The chain spans x 157.66..212.62 and y 130.88..162.07 in the file, so it renders wider than
    // tall — the "horizontal" this test is named for. Reading the points y-first transposed that
    // into a vertical stack while these assertions described the transpose as if it were the truth.
    const chainXs = [...markup.matchAll(/native-bond-line[^>]*?\bx1="([-0-9.]+)"/g)].map((m) => Number(m[1]));
    const chainYs = [...markup.matchAll(/native-bond-line[^>]*?\by1="([-0-9.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.max(...chainXs) - Math.min(...chainXs)).toBeGreaterThan(Math.max(...chainYs) - Math.min(...chainYs));

    // bond_001 joins p="157.6553 130.875" to p="157.6553 147.375": same x, so it hangs vertically
    // off the left end of that horizontal chain.
    expect(svgLineNumberAttribute(firstBondMarkup, "x1")).toBeCloseTo(210.20706666666667);
    expect(svgLineNumberAttribute(firstBondMarkup, "y1")).toBeCloseTo(174.5);
    expect(svgLineNumberAttribute(firstBondMarkup, "x2")).toBeCloseTo(210.20706666666667);
    expect(svgLineNumberAttribute(firstBondMarkup, "y2")).toBeCloseTo(196.5);
    // bond_006 branches up and to the right, from p="199.1462 145.5677" to p="212.6208 136.0448".
    expect(svgLineNumberAttribute(branchBondMarkup, "x2")).toBeGreaterThan(svgLineNumberAttribute(branchBondMarkup, "x1"));
    expect(svgLineNumberAttribute(branchBondMarkup, "y2")).toBeLessThan(svgLineNumberAttribute(branchBondMarkup, "y1"));
  });

  it("renders the BactVue visible CDXML subset with text, molecules, and explicit compatibility fallbacks", () => {
    const opened = openNativeDocument(readFileSync("packages/fixtures/cdxml/bactvue-visible-subset.cdxml", "utf8"));
    if (!opened.document) {
      throw new Error(`Expected BactVue visible CDXML import, got warnings: ${opened.warnings.map((item) => item.code).join(", ")}`);
    }
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: opened.document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(opened.source).toBe("external-cdxml");
    expect(opened.document.pages[0].objects
      .filter((object): object is MoleculeObject => object.type === "molecule")
      .map((object) => object.atoms.length)
    ).toEqual([5, 2, 2]);
    expect(opened.document.pages[0].objects
      .filter((object): object is MoleculeObject => object.type === "molecule")
      .map((object) => object.bonds.length)
    ).toEqual([4, 1, 1]);
    expect(markup).toContain("DIPEA, DMSO");
    // This third-party fixture writes ArrowType="FullHead". It now imports as an editable art arrow
    // (a graphic with a filled end marker) rather than the legacy reaction-arrow object, so it renders
    // with the graphic arrowhead marker. Its chemical identity is preserved for CDXML re-export.
    expect(markup).toContain("graphic-marker-end-");
    expect(markup).toContain("graphic-object");
    expect(markup).toContain('data-bracket-kind="round"');
    expect(markup).toContain("generic-object");
    expect(markup).toContain('data-atom-count="5"');
  });

  it("renders asymmetric double bonds with overlap clearance strokes", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Double Bond Render"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }
    const doubleBond = applyNativeMoleculeBondOrderTarget(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: doubleBond,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect((markup.match(/native-bond-line/g) ?? []).length).toBe(2);
    expect(markup).not.toContain("native-bond-knockout");
    expect(markup).toContain('data-bond-segment="primary"');
    expect(markup).toContain('data-bond-segment="secondary"');
    expect(markup).toContain('data-double-bond-side="left"');
  });

  it("renders automatic terminal C=O double bonds centered with equal-length strokes", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Carbonyl Render"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected molecule fixture.");
    }
    const withOxygen = applyNativeAtomElementTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }, "O");
    const carbonyl = applyNativeMoleculeBondOrderTarget(withOxygen, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    });
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: carbonyl,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const carbonylLineMarkups = markup.match(
      /<line class="native-bond-line native-bond-double" data-bond-id="bond_001" data-bond-order="double" data-bond-segment="(?:primary|secondary)"[^>]*>/g
    ) ?? [];
    const primaryLineMarkup = carbonylLineMarkups.find((line) => line.includes('data-bond-segment="primary"')) ?? "";
    const secondaryLineMarkup = carbonylLineMarkups.find((line) => line.includes('data-bond-segment="secondary"')) ?? "";

    expect(markup).toContain('data-structure="C=O"');
    expect(markup).toContain('data-atom-label="O"');
    expect(carbonylLineMarkups).toHaveLength(2);
    expect(primaryLineMarkup).not.toBe("");
    expect(secondaryLineMarkup).not.toBe("");
    expect(primaryLineMarkup).toContain('data-double-bond-side="center"');
    expect(secondaryLineMarkup).toContain('data-double-bond-side="center"');
    // Orientation-agnostic (the seed bond rises at 30° now): both strokes remain parallel to
    // the bond axis, equally long, and lie on opposite sides at half their mutual gap.
    const carbonAtom = molecule.atoms.find((atom) => atom.id === "atom_001");
    const oxygenAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!carbonAtom || !oxygenAtom) {
      throw new Error("Expected carbonyl atoms.");
    }
    const axisLength = Math.hypot(oxygenAtom.x - carbonAtom.x, oxygenAtom.y - carbonAtom.y);
    const axis = { x: (oxygenAtom.x - carbonAtom.x) / axisLength, y: (oxygenAtom.y - carbonAtom.y) / axisLength };
    const along = (line: string, point: "1" | "2") =>
      (svgLineNumberAttribute(line, `x${point}`) - carbonAtom.x) * axis.x +
      (svgLineNumberAttribute(line, `y${point}`) - carbonAtom.y) * axis.y;
    const across = (line: string, point: "1" | "2") =>
      (svgLineNumberAttribute(line, `x${point}`) - carbonAtom.x) * -axis.y +
      (svgLineNumberAttribute(line, `y${point}`) - carbonAtom.y) * axis.x;
    const primarySpan = [along(primaryLineMarkup, "1"), along(primaryLineMarkup, "2")].sort((a, b) => a - b);
    const secondarySpan = [along(secondaryLineMarkup, "1"), along(secondaryLineMarkup, "2")].sort((a, b) => a - b);
    expect(svgLineLength(primaryLineMarkup)).toBeCloseTo(svgLineLength(secondaryLineMarkup), 6);
    expect(primarySpan[0]).toBeCloseTo(secondarySpan[0], 6);
    expect(primarySpan[1]).toBeCloseTo(secondarySpan[1], 6);
    const primaryOffset = across(primaryLineMarkup, "1");
    const secondaryOffset = across(secondaryLineMarkup, "1");
    const doubleBondGap = Math.abs(primaryOffset - secondaryOffset);
    expect(primaryOffset * secondaryOffset).toBeLessThan(0);
    expect(Math.abs(primaryOffset)).toBeCloseTo(doubleBondGap / 2, 6);
    expect(Math.abs(secondaryOffset)).toBeCloseTo(doubleBondGap / 2, 6);
  });

  it("renders document object order as explicit visual layers for molecule over-under crossings", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Layer Render"), { x: 200, y: 220 });
    const second = insertNativeSingleBondMolecule(first, { x: 200, y: 220 });
    const sentBackward = reorderSelectedDocumentObject(second, "backward");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: sentBackward,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const backObjectIndex = markup.indexOf('data-object-id="mol_bond_002"');
    const frontObjectIndex = markup.indexOf('data-object-id="mol_bond_001"');

    expect(sentBackward.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_002", "mol_bond_001"]);
    expect(backObjectIndex).toBeGreaterThan(-1);
    expect(frontObjectIndex).toBeGreaterThan(-1);
    expect(backObjectIndex).toBeLessThan(frontObjectIndex);
    expect(markup).toContain('data-object-id="mol_bond_002" data-layer-index="0"');
    expect(markup).toContain('data-object-id="mol_bond_001" data-layer-index="1"');
    const layerZIndex = (objectId: string, layerIndex: number) => {
      const marker = `data-object-id="${objectId}" data-layer-index="${layerIndex}"`;
      const markerIndex = markup.indexOf(marker);
      const openingTagStart = markup.lastIndexOf("<", markerIndex);
      const openingTagEnd = markup.indexOf(">", markerIndex);
      const openingTag = markup.slice(openingTagStart, openingTagEnd + 1);
      const style = openingTag.match(/\bstyle="([^"]*)"/)?.[1] ?? "";
      const zIndex = style.match(/(?:^|;)\s*z-index:\s*(\d+)(?:;|$)/)?.[1];
      return Number(zIndex);
    };
    const backZIndex = layerZIndex("mol_bond_002", 0);
    const frontZIndex = layerZIndex("mol_bond_001", 1);

    expect(backZIndex).toBe(20);
    expect(frontZIndex).toBe(21);
    expect(backZIndex).toBeLessThan(frontZIndex);

    expect(markup).not.toContain("native-bond-knockout");
  });

  it("renders native molecule visuals in the same object layer stack as art graphics", () => {
    const withMolecule = insertNativeSingleBondMolecule(createPhase4Document("Mixed Art Molecule Layers"), { x: 220, y: 240 });
    const moleculeId = withMolecule.selection.objectIds[0] ?? "";
    const withRect = insertNativeArtGraphicObject(withMolecule, { x: 220, y: 240 }, "tool.art.rect");
    const rectId = withRect.selection.objectIds[0] ?? "";
    const sentBack = reorderSelectedDocumentObject(withRect, "back");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: sentBack,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const pageSvgStart = markup.indexOf('data-page-svg-surface="true"');
    const rectOverlayIndex = markup.indexOf(`data-object-id="${rectId}" data-layer-index="0" data-graphic-kind="rect"`);
    const moleculeOverlayIndex = markup.indexOf(`data-object-id="${moleculeId}" data-layer-index="1" data-structure="CC"`);
    const moleculeVisualIndex = markup.indexOf('data-native-molecule-overlay-visual="true"', moleculeOverlayIndex);
    const moleculeBondIndex = markup.indexOf('class="native-bond-line native-bond-single"', moleculeVisualIndex);

    expect(sentBack.pages[0].objects.map((object) => object.id)).toEqual([rectId, moleculeId]);
    expect(pageSvgStart).toBeGreaterThan(-1);
    expect(rectOverlayIndex).toBeGreaterThan(-1);
    expect(moleculeOverlayIndex).toBeGreaterThan(-1);
    expect(markup.slice(pageSvgStart, rectOverlayIndex)).not.toContain(`data-object-id="${moleculeId}"`);
    expect(rectOverlayIndex).toBeLessThan(moleculeOverlayIndex);
    expect(moleculeVisualIndex).toBeGreaterThan(moleculeOverlayIndex);
    expect(moleculeBondIndex).toBeGreaterThan(moleculeVisualIndex);
  });

  it("renders selected atom layer controls in the object context menu", () => {
    const markup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_depth",
        objectIndex: 0,
        objectCount: 2,
        targetKind: "atom",
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );

    expect(markup).toContain('data-context-object-id="mol_depth"');
    expect(markup).toContain('data-context-target-kind="atom"');
    expect(markup).toContain("Molecule layer");
    expect(markup).not.toContain("Bond depth");
    expect(markup).not.toContain("Bring Bond In Front");
    expect(markup).toContain('data-command-id="layout.bringForward"');
    expect(markup).toContain("Move Object Forward");
    expect(markup).toContain('data-command-id="layout.bringToFront"');
    expect(markup).toContain("Move Object to Front");
    expect(markup).toContain('data-command-id="layout.sendBackward"');
    expect(markup).toContain("Move Object Backward");
    expect(markup).toContain('data-command-id="layout.sendToBack"');
    expect(markup).toContain("Move Object to Back");
  });

  it("offers Clear Warning / Restore Warning on flagged atoms in the context menu", () => {
    const warningMarkup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_warn",
        objectIndex: 0,
        objectCount: 1,
        targetKind: "atom",
        atomWarning: {
          scope: [{ objectId: "mol_warn", atomIds: ["atom_001"] }],
          suppressed: false,
          count: 1
        },
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );
    expect(warningMarkup).toContain('data-command-id="atom.toggleWarningSuppression"');
    expect(warningMarkup).toContain("Clear Warning");
    expect(warningMarkup).not.toContain("Restore Warning");

    const suppressedMarkup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_warn",
        objectIndex: 0,
        objectCount: 1,
        targetKind: "atom",
        atomWarning: {
          scope: [{ objectId: "mol_warn", atomIds: ["atom_001"] }],
          suppressed: true,
          count: 1
        },
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );
    expect(suppressedMarkup).toContain("Restore Warning");

    // Multi-warning scopes pluralize.
    const pluralMarkup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_warn",
        objectIndex: 0,
        objectCount: 1,
        targetKind: "object",
        atomWarning: {
          scope: [{ objectId: "mol_warn" }],
          suppressed: false,
          count: 3
        },
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );
    expect(pluralMarkup).toContain("Clear Warnings");

    // No warning context, no item.
    const plainMarkup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_plain",
        objectIndex: 0,
        objectCount: 1,
        targetKind: "atom",
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );
    expect(plainMarkup).not.toContain("atom.toggleWarningSuppression");
  });

  it("scopes warning suppression to selected atoms across multiple molecules", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Cross-molecule Warning Scope"), { x: 200, y: 220 });
    let document = insertNativeSingleBondMolecule(first, { x: 320, y: 220 });
    const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    if (molecules.length !== 2) {
      throw new Error("Expected two native molecule fixtures.");
    }

    for (const molecule of molecules) {
      for (const atom of molecule.atoms) {
        document = applyNativeAtomElementTarget(document, {
          objectId: molecule.id,
          kind: "atom",
          atomId: atom.id,
          distanceToPointer: 0
        }, "N", { literal: true });
      }
    }
    document = selectDocumentObjects(document, document.pages[0].id, molecules.map((molecule) => molecule.id));

    const selectedAtomIds = molecules.map((molecule) => molecule.atoms[0].id);
    const scope = nativeWarningSuppressionScopeForSelection(
      document,
      molecules.map((molecule, index) => ({
        objectId: molecule.id,
        kind: "atom" as const,
        atomId: selectedAtomIds[index]
      })),
      molecules[1].id,
      "atom",
      true
    );
    expect(scope).toEqual(molecules.map((molecule, index) => ({
      objectId: molecule.id,
      atomIds: [selectedAtomIds[index]]
    })));

    const cleared = applyNativeWarningSuppressionToScope(document, scope, true);
    for (const [index, molecule] of molecules.entries()) {
      const clearedMolecule = cleared.pages[0].objects.find((object): object is MoleculeObject =>
        object.id === molecule.id && object.type === "molecule"
      );
      expect(clearedMolecule?.atoms.find((atom) => atom.id === selectedAtomIds[index])?.warningSuppressed).toBe(true);
      expect(clearedMolecule?.atoms.find((atom) => atom.id === molecule.atoms[1].id)?.warningSuppressed).toBeUndefined();
      expect(clearedMolecule ? nativeMoleculeInvalidAtomStates(clearedMolecule).map((state) => state.atomId) : [])
        .toEqual(molecule.atoms.map(atom => atom.id));
      expect(clearedMolecule ? nativeMoleculeInvalidAtomStates(clearedMolecule)
        .filter(state => !state.warningSuppressed).map(state => state.atomId) : [])
        .toEqual([molecule.atoms[1].id]);
    }
  });

  it("keeps whole-molecule warning scope for a whole-object multi-selection", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Whole-molecule Warning Scope"), { x: 200, y: 220 });
    const document = insertNativeSingleBondMolecule(first, { x: 320, y: 220 });
    const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const selectedDocument = selectDocumentObjects(
      document,
      document.pages[0].id,
      molecules.map((molecule) => molecule.id)
    );

    expect(nativeWarningSuppressionScopeForSelection(
      selectedDocument,
      [],
      molecules[1].id,
      "atom",
      true
    )).toEqual(molecules.map((molecule) => ({ objectId: molecule.id })));
  });

  it("keeps a single partial warning scope limited to that molecule's selected atom", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Single Warning Scope"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const atomId = molecule.atoms[0].id;

    expect(nativeWarningSuppressionScopeForSelection(
      document,
      [{ objectId: molecule.id, kind: "atom", atomId }],
      molecule.id,
      "atom",
      false
    )).toEqual([{ objectId: molecule.id, atomIds: [atomId] }]);
  });

  it("renders bond depth controls in the object context menu", () => {
    const markup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_front",
        objectIndex: 1,
        objectCount: 2,
        targetKind: "bond",
        bondDepthContext: {
          targetBondRefs: [{ objectId: "mol_front", bondId: "bond_001" }],
          relevantCrossings: [{
            key: "mol_back::bond_001|mol_front::bond_001",
            bonds: [
              { objectId: "mol_back", bondId: "bond_001" },
              { objectId: "mol_front", bondId: "bond_001" }
            ],
            front: { objectId: "mol_front", bondId: "bond_001" },
            back: { objectId: "mol_back", bondId: "bond_001" },
            hasOverride: true
          }],
          hasOverrides: true
        },
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );

    expect(markup).toContain('data-context-target-kind="bond"');
    expect(markup).toContain("Bond depth");
    expect(markup).toContain('data-command-id="bondDepth.bringInFront"');
    expect(markup).toContain("Bring Bond In Front");
    expect(markup).toContain('data-command-id="bondDepth.sendBehind"');
    expect(markup).toContain("Send Bond Behind");
    expect(markup).toContain('data-command-id="bondDepth.useDefault"');
    expect(markup).toContain("Use Default Bond Depth");
    expect(markup).toContain("Molecule layer");
    expect(markup).not.toContain("Flip Crossing");
    expect(markup).not.toContain("Clear Crossing Override");
  });

  it("uses selected-bonds labels for multi-bond depth context", () => {
    const markup = renderToStaticMarkup(
      createElement(ObjectLayerContextMenu, {
        objectId: "mol_front",
        objectIndex: 1,
        objectCount: 2,
        targetKind: "parts",
        bondDepthContext: {
          targetBondRefs: [
            { objectId: "mol_front", bondId: "bond_001" },
            { objectId: "mol_front", bondId: "bond_002" }
          ],
          relevantCrossings: [{
            key: "mol_back::bond_001|mol_front::bond_001",
            bonds: [
              { objectId: "mol_back", bondId: "bond_001" },
              { objectId: "mol_front", bondId: "bond_001" }
            ],
            front: { objectId: "mol_front", bondId: "bond_001" },
            back: { objectId: "mol_back", bondId: "bond_001" },
            hasOverride: false
          }],
          hasOverrides: false
        },
        position: { x: 20, y: 30 },
        onInvoke: () => undefined
      })
    );

    expect(markup).toContain('data-context-target-kind="parts"');
    expect(markup).toContain("Molecule layer");
    expect(markup).toContain("Bring Selected Bonds In Front");
    expect(markup).toContain("Send Selected Bonds Behind");
    expect(markup).not.toContain("Use Default Bond Depth");
  });

  it("preserves whole-molecule selection when right-clicking native geometry inside it", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Whole Right Click"), { x: 200, y: 220 });
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const selectedDocument = {
      ...document,
      selection: {
        objectIds: [molecule.id]
      }
    };

    expect(nativeContextMenuSelectionResolutionFromHit(
      selectedDocument,
      molecule.id,
      {
        kind: "bond",
        bondId: "bond_001",
        fromAtomId: "atom_001",
        toAtomId: "atom_002",
        distanceToPointer: 0
      },
      undefined
    )).toEqual({ targetKind: "object" });
  });

  it("right-click over a selected bond's endpoint atom preserves the multi-part selection", () => {
    // The selection blob draws a selected bond's endpoint atoms as selected, so right-clicking
    // such an atom (the hit-test is atom-first) must NOT collapse a multi-part selection down to
    // that single atom. A genuinely unrelated atom still replaces the selection.
    const document = insertNativeTemplateMolecule(createPhase4Document("Endpoint Right Click"), { x: 300, y: 300 }, "benzene");
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const bond = molecule.bonds[0];
    const partsSelection = {
      objectId: molecule.id,
      kind: "parts" as const,
      atomIds: [] as string[],
      bondIds: [bond.id]
    };
    const unrelatedAtom = molecule.atoms.find(
      (atom) => atom.id !== bond.fromAtomId && atom.id !== bond.toAtomId
    );
    if (!unrelatedAtom) {
      throw new Error("expected a non-endpoint atom in the benzene fixture");
    }

    // Endpoint atom of the selected bond → multi-part selection preserved.
    expect(nativeContextMenuSelectionResolutionFromHit(
      document,
      molecule.id,
      { kind: "atom", atomId: bond.fromAtomId, distanceToPointer: 0 },
      partsSelection
    )).toEqual({ selectedPart: partsSelection, targetKind: "parts" });

    // Unrelated atom → selection collapses to that atom (strict, unchanged behavior).
    expect(nativeContextMenuSelectionResolutionFromHit(
      document,
      molecule.id,
      { kind: "atom", atomId: unrelatedAtom.id, distanceToPointer: 0 },
      partsSelection
    )).toEqual({
      selectedPart: { objectId: molecule.id, kind: "atom", atomId: unrelatedAtom.id },
      targetKind: "atom"
    });
  });

  it("dragging from a selected bond's endpoint atom targets the whole selected fragment", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Endpoint Drag"), { x: 300, y: 300 }, "benzene");
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const bond = molecule.bonds[0];
    const partsSelection = {
      objectId: molecule.id,
      kind: "parts" as const,
      atomIds: [] as string[],
      bondIds: [bond.id]
    };

    expect(nativeMoleculeSelectionDragIntent(
      document,
      molecule.id,
      partsSelection,
      { kind: "atom", atomId: bond.fromAtomId, distanceToPointer: 0 }
    )).toEqual({ kind: "native-part", target: partsSelection });
  });

  it("right-click selection still resolves a native bond when the whole molecule is not selected", () => {
    const selection = nativeContextMenuSelectionResolutionFromHit(
      createPhase4Document("Part Right Click"),
      "mol_depth",
      {
        kind: "bond",
        bondId: "bond_bridge",
        fromAtomId: "atom_002",
        toAtomId: "atom_003",
        distanceToPointer: 0
      },
      undefined
    );

    expect(selection).toEqual({
      selectedPart: {
        objectId: "mol_depth",
        kind: "bond",
        bondId: "bond_bridge"
      },
      targetKind: "bond"
    });
  });

  it("derives object-qualified bond depth refs from native selections", () => {
    expect(bondDepthRefsFromNativeSelection({
      objectId: "mol_depth",
      kind: "bond",
      bondId: "bond_bridge"
    })).toEqual([{ objectId: "mol_depth", bondId: "bond_bridge" }]);
    expect(bondDepthRefsFromNativeSelection({
      objectId: "mol_depth",
      kind: "parts",
      atomIds: ["atom_001"],
      bondIds: ["bond_left", "bond_bridge"]
    })).toEqual([
      { objectId: "mol_depth", bondId: "bond_left" },
      { objectId: "mol_depth", bondId: "bond_bridge" }
    ]);
    expect(bondDepthRefsFromNativeSelection({
      objectId: "mol_depth",
      kind: "atom",
      atomId: "atom_001"
    })).toEqual([]);

    const atomDocument = insertNativeSingleBondMolecule(createPhase4Document("Atom Depth Refs"), { x: 200, y: 220 });
    const atomMolecule = atomDocument.pages[0].objects[0] as MoleculeObject;
    expect(bondDepthRefsFromNativeSelection({
      objectId: atomMolecule.id,
      kind: "atom",
      atomId: "atom_001"
    }, atomDocument)).toEqual([{ objectId: atomMolecule.id, bondId: "bond_001" }]);
  });

  it("derives relevant crossing context from selected bonds", () => {
    const target = { objectId: "mol_depth", bondId: "bond_bridge" };
    const other = { objectId: "mol_other", bondId: "bond_001" };
    const context = bondDepthContextFromNativeSelection({
      objectId: "mol_depth",
      kind: "parts",
      atomIds: ["atom_001"],
      bondIds: ["bond_bridge"]
    }, [{
      key: "mol_depth::bond_bridge|mol_other::bond_001",
      bonds: [target, other] as [typeof target, typeof other],
      front: other,
      back: target,
      point: { x: 160, y: 180 },
      clearancePx: 8,
      hasOverride: true
    }]);

    expect(context).toEqual({
      targetBondRefs: [target],
      relevantCrossings: [{
        key: "mol_depth::bond_bridge|mol_other::bond_001",
        bonds: [target, other],
        front: other,
        back: target,
        hasOverride: true
      }],
      hasOverrides: true
    });
  });

  it("plans bond-depth patches across all relevant crossings", () => {
    const target = { objectId: "mol_depth", bondId: "bond_bridge" };
    const bondA = { objectId: "mol_a", bondId: "bond_a" };
    const bondB = { objectId: "mol_b", bondId: "bond_b" };
    const crossingOne = {
      key: "mol_a::bond_a|mol_depth::bond_bridge",
      bonds: [bondA, target] as [typeof bondA, typeof target],
      front: bondA,
      back: target,
      hasOverride: false
    };
    const crossingTwo = {
      key: "mol_b::bond_b|mol_depth::bond_bridge",
      bonds: [bondB, target] as [typeof bondB, typeof target],
      front: bondB,
      back: target,
      hasOverride: false
    };
    const context = {
      targetBondRefs: [target],
      relevantCrossings: [crossingOne, crossingTwo],
      hasOverrides: false
    };

    expect(planBondDepthPatches("page_001", context, "bondDepth.bringInFront")).toEqual([
      {
        op: "setCrossingOverride",
        pageId: "page_001",
        crossing: { bonds: crossingOne.bonds, front: target }
      },
      {
        op: "setCrossingOverride",
        pageId: "page_001",
        crossing: { bonds: crossingTwo.bonds, front: target }
      }
    ]);
    expect(planBondDepthPatches("page_001", {
      ...context,
      relevantCrossings: [{ ...crossingOne, front: target, back: bondA }]
    }, "bondDepth.sendBehind")).toEqual([{
      op: "setCrossingOverride",
      pageId: "page_001",
      crossing: { bonds: crossingOne.bonds, front: bondA }
    }]);
  });

  it("routes layer commands on selected molecule parts to bond depth instead of object order", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Part Layer Command"), { x: 180, y: 180 });
    const document = insertNativeSingleBondMolecule(first, { x: 180, y: 180 });
    const horizontal = document.pages[0].objects[0] as MoleculeObject;
    const vertical = document.pages[0].objects[1] as MoleculeObject;
    const crossingDocument = applyPatch(document, {
      op: "updateObject",
      objectId: vertical.id,
      changes: {
        x: 158,
        y: 138,
        width: 44,
        height: 84,
        atoms: [
          { ...vertical.atoms[0], x: 180, y: 140 },
          { ...vertical.atoms[1], x: 180, y: 220 }
        ]
      }
    });
    const originalOrder = crossingDocument.pages[0].objects.map((object) => object.id);
    const bondSelection = {
      objectId: vertical.id,
      kind: "bond" as const,
      bondId: "bond_001"
    };
    const atomSelection = {
      objectId: vertical.id,
      kind: "atom" as const,
      atomId: "atom_001"
    };

    const bondResult = applyLayerCommandToDocumentSelection(crossingDocument, "layout.sendToBack", {
      selectedNativeMoleculePart: bondSelection
    });
    const atomResult = applyLayerCommandToDocumentSelection(crossingDocument, "layout.sendBackward", {
      selectedNativeMoleculePart: atomSelection
    });

    expect(bondResult.bondDepthCommandId).toBe("bondDepth.sendBehind");
    expect(atomResult.bondDepthCommandId).toBe("bondDepth.sendBehind");
    expect(bondResult.document.pages[0].objects.map((object) => object.id)).toEqual(originalOrder);
    expect(atomResult.document.pages[0].objects.map((object) => object.id)).toEqual(originalOrder);
    expect(bondResult.bondDepthContext?.targetBondRefs).toEqual([
      { objectId: vertical.id, bondId: "bond_001" }
    ]);
    expect(atomResult.bondDepthContext?.targetBondRefs).toEqual([
      { objectId: vertical.id, bondId: "bond_001" }
    ]);
    expect(bondResult.document.pages[0].crossings).toEqual([{
      bonds: [
        { objectId: horizontal.id, bondId: "bond_001" },
        { objectId: vertical.id, bondId: "bond_001" }
      ],
      front: { objectId: horizontal.id, bondId: "bond_001" }
    }]);
    expect(atomResult.document.pages[0].crossings).toEqual(bondResult.document.pages[0].crossings);
  });

  it("skips selected-selected crossings for directional depth and clears defaults", () => {
    const left = { objectId: "mol_depth", bondId: "bond_left" };
    const right = { objectId: "mol_depth", bondId: "bond_right" };
    const crossing = {
      key: "mol_depth::bond_left|mol_depth::bond_right",
      bonds: [left, right] as [typeof left, typeof right],
      front: left,
      back: right,
      hasOverride: true
    };
    const context = {
      targetBondRefs: [left, right],
      relevantCrossings: [crossing],
      hasOverrides: true
    };

    expect(planBondDepthPatches("page_001", context, "bondDepth.bringInFront")).toEqual([]);
    expect(planBondDepthPatches("page_001", context, "bondDepth.sendBehind")).toEqual([]);
    expect(planBondDepthPatches("page_001", context, "bondDepth.useDefault")).toEqual([{
      op: "clearCrossingOverride",
      pageId: "page_001",
      bonds: crossing.bonds
    }]);
  });

  it("clears cross-object crossing overrides for object layer moves", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Layer Crossing Defaults"), { x: 200, y: 220 });
    const document = insertNativeSingleBondMolecule(first, { x: 200, y: 220 });
    const page = document.pages[0];
    const selectedRef = { objectId: "mol_bond_001", bondId: "bond_001" };
    const neighborRef = { objectId: "mol_bond_002", bondId: "bond_001" };
    const withCrossing = {
      ...document,
      pages: [{
        ...page,
        crossings: [{
          bonds: [selectedRef, neighborRef] as [typeof selectedRef, typeof neighborRef],
          front: neighborRef
        }]
      }]
    };

    expect(crossingClearPatchesForObjectLayerPlacement(
      withCrossing.pages[0],
      "mol_bond_001",
      "forward"
    )).toEqual([{
      op: "clearCrossingOverride",
      pageId: page.id,
      bonds: [selectedRef, neighborRef]
    }]);

    const moved = reorderSelectedDocumentObjectWithCrossingDefaults({
      ...withCrossing,
      selection: { pageId: page.id, objectIds: ["mol_bond_001"] }
    }, "forward");

    expect(moved.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_002", "mol_bond_001"]);
    expect(moved.pages[0].crossings).toEqual([]);
  });

  it("limits one-step layer crossing resets to the object being passed", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Layer Crossing Neighbor"), { x: 200, y: 220 });
    const second = insertNativeSingleBondMolecule(first, { x: 200, y: 220 });
    const document = insertNativeSingleBondMolecule(second, { x: 200, y: 220 });
    const page = document.pages[0];
    const selectedRef = { objectId: "mol_bond_001", bondId: "bond_001" };
    const neighborRef = { objectId: "mol_bond_002", bondId: "bond_001" };
    const nonNeighborRef = { objectId: "mol_bond_003", bondId: "bond_001" };
    const withCrossings = {
      ...document,
      pages: [{
        ...page,
        crossings: [
          {
            bonds: [selectedRef, neighborRef] as [typeof selectedRef, typeof neighborRef],
            front: neighborRef
          },
          {
            bonds: [selectedRef, nonNeighborRef] as [typeof selectedRef, typeof nonNeighborRef],
            front: nonNeighborRef
          }
        ]
      }]
    };

    expect(crossingClearPatchesForObjectLayerPlacement(
      withCrossings.pages[0],
      "mol_bond_001",
      "forward"
    )).toEqual([{
      op: "clearCrossingOverride",
      pageId: page.id,
      bonds: [selectedRef, neighborRef]
    }]);
    expect(crossingClearPatchesForObjectLayerPlacement(
      withCrossings.pages[0],
      "mol_bond_001",
      "front"
    )).toHaveLength(2);
  });

  it("renders later bonds over earlier crossing bonds inside one molecule", () => {
    const crossingMolecule = {
      id: "mol_crossing",
      type: "molecule",
      x: 120,
      y: 120,
      width: 120,
      height: 120,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "CC.CC",
      atoms: [
        { id: "atom_back_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_back_002", element: "C", x: 220, y: 180, formalCharge: 0 },
        { id: "atom_front_001", element: "C", x: 180, y: 140, formalCharge: 0 },
        { id: "atom_front_002", element: "C", x: 180, y: 220, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_back", fromAtomId: "atom_back_001", toAtomId: "atom_back_002", order: "single" },
        { id: "bond_front", fromAtomId: "atom_front_001", toAtomId: "atom_front_002", order: "single" }
      ],
      chemistry: {
        formula: "C4H12",
        atomCount: 4,
        bondCount: 2,
        totalCharge: 0,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatch(
      createPhase4Document("Crossing Bond Render"),
      { op: "addObject", pageId: "page_001", object: crossingMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const backLayerIndex = markup.indexOf('data-bond-layer-id="bond_back"');
    const frontLayerIndex = markup.indexOf('data-bond-layer-id="bond_front"');
    const backLayerMarkup = markup.slice(backLayerIndex, frontLayerIndex);
    const frontLayerMarkup = markup.slice(frontLayerIndex);

    expect(markup).toContain('class="page-svg-surface"');
    expect(markup).not.toContain('class="molecule-glyph"');
    expect(backLayerIndex).toBeGreaterThan(-1);
    expect(frontLayerIndex).toBeGreaterThan(-1);
    expect(backLayerIndex).toBeLessThan(frontLayerIndex);
    expect((backLayerMarkup.match(/native-bond-line/g) ?? []).length).toBe(2);
    expect((frontLayerMarkup.match(/native-bond-line/g) ?? []).length).toBe(1);
    expect(markup).toContain("native-crossing-hit-target");
    expect(markup).toContain("native-bond-hover-decorator");
    expect(markup).not.toContain("native-bond-knockout");
  });

  it("does not render over-under gaps for bonds sharing one atom", () => {
    const geminalMolecule = {
      id: "mol_geminal",
      type: "molecule",
      x: 120,
      y: 120,
      width: 130,
      height: 130,
      rotation: 0,
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        source: "chemdraft-native-drawing"
      },
      structureFormat: "smiles",
      structure: "CC(C)C",
      atoms: [
        { id: "atom_center", element: "C", x: 180, y: 180, formalCharge: 0 },
        { id: "atom_left", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_up", element: "C", x: 200, y: 140, formalCharge: 0 },
        { id: "atom_right", element: "C", x: 220, y: 165, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_left", toAtomId: "atom_center", order: "single" },
        { id: "bond_up", fromAtomId: "atom_center", toAtomId: "atom_up", order: "single" },
        { id: "bond_right", fromAtomId: "atom_center", toAtomId: "atom_right", order: "single" }
      ],
      chemistry: {
        formula: "C4H10",
        atomCount: 4,
        bondCount: 3,
        totalCharge: 0,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: [],
        warnings: []
      },
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatch(
      createPhase4Document("Geminal Render"),
      { op: "addObject", pageId: "page_001", object: geminalMolecule },
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const upLine = markup.match(/<line class="native-bond-line native-bond-single" data-bond-id="bond_up"[^>]*>/)?.[0] ?? "";

    expect(upLine).toContain('x1="180"');
    expect(upLine).toContain('y1="180"');
    expect(markup).not.toContain("native-bond-knockout");
  });


  it("renders canvas geometry from the active document page layout", () => {
    const document = setDocumentPageSize(createPhase4Document("A4 Canvas"), "a4");
    const markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(markup).toContain(`--page-layout-width:${document.pages[0].width}px`);
    expect(markup).toContain(`--page-layout-height:${document.pages[0].height}px`);
  });

  it("sets ruler units from the active document page family", () => {
    const a4Document = setDocumentPageSize(createPhase4Document("Metric Canvas"), "a4");
    const legalDocument = setDocumentPageSize(createPhase4Document("US Legal Canvas"), "legal");
    const a4Markup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: a4Document,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );
    const legalMarkup = renderToStaticMarkup(
      createElement(MainWindow, {
        initialDocument: legalDocument,
        initialPaletteMode: "hidden",
        nativePalette: true
      })
    );

    expect(a4Markup).toContain(">cm</span>");
    expect(a4Markup).toContain("crosshair-tick-half");
    expect(legalMarkup).toContain(">in</span>");
    expect(legalMarkup).toContain("crosshair-tick-quarter");
  });

  it("updates page size and orientation without mutating molecule payloads", () => {
    const document = applyAnalysisToSelectedMolecule(
      insertAdapterFallbackMolecule(createPhase4Document("Payload Fixture")),
      {
        input: { format: "smiles", value: "CCO" },
        validation: { valid: true, errors: [], warnings: [] },
        properties: {
          formula: "C2H6O",
          averageMass: 46.069,
          exactMass: 46.0419,
          totalCharge: 0,
          atomCount: 3,
          bondCount: 2,
          stereochemistry: []
        },
        warnings: []
      }
    );
    const moleculeBefore = document.pages[0].objects[0];
    const resized = setDocumentPageOrientation(setDocumentPageSize(document, "a1"), "landscape");

    expect(resized.pages[0].layout).toMatchObject({ presetId: "a1", orientation: "landscape" });
    expect(resized.pages[0].objects[0]).toEqual(moleculeBefore);
    expect(resized.selection).toEqual(document.selection);
  });
});

it("registers a customizable ordinary-arrow conditions command behind the opt-in gate",()=>{
  const doc=createPhase4Document();
  const command=allShellCommands(doc).find(command=>command.id==="arrow.conditions");
  expect(command).toMatchObject({title:"Reaction conditions…",enabled:false,disabledReason:"Enable Compound layout tools in Settings"});
  expect(isValidToolsetCommandId("arrow.conditions")).toBe(true);
});
