import { describe, expect, it } from "vitest";
import {
  createDoubleBondPositionActions,
  moleculeDoubleBondPositionCommandId,
  moleculeDoubleBondPositionForCommand,
  moleculeAtomLabelAlignmentCommandId,
  moleculeAtomLabelAlignmentForCommand,
  moleculeAtomLabelBackgroundColorCommandId,
  moleculeAtomLabelBackgroundCommandId,
  moleculeAtomLabelFontFaceCommandId,
  moleculeAtomLabelFontFaceForCommand,
  moleculeAtomLabelFontFamilyCommandId,
  moleculeAtomLabelFontFamilyForCommand,
  moleculeAtomLabelHideImplicitHydrogensCommandId,
  moleculeAtomLabelHideImplicitHydrogensForCommand,
  moleculeAtomLabelPlacementCommandId,
  moleculeAtomLabelPlacementForCommand,
  moleculeAtomLabelShowTerminalCarbonsCommandId,
  moleculeAtomLabelShowTerminalCarbonsForCommand,
  moleculeStructureAtomEnhancedStereochemistryCommandId,
  moleculeStructureAtomEnhancedStereochemistryForCommand,
  moleculeStructureBondBoldWidthCommandId,
  moleculeStructureBondBoldWidthForCommand,
  moleculeStructureBondHashSpacingCommandId,
  moleculeStructureBondHashSpacingForCommand,
  moleculeStructureBondLengthCommandId,
  moleculeStructureBondLengthForCommand,
  moleculeStructureBondLineCapCommandId,
  moleculeStructureBondLineCapForCommand,
  moleculeStructureBondReactionIndicatorsCommandId,
  moleculeStructureBondReactionIndicatorsForCommand,
  moleculeStructureBondSpacingModeCommandId,
  moleculeStructureBondSpacingModeForCommand,
  moleculeStructureBondSpacingPercentCommandId,
  moleculeStructureBondSpacingPercentForCommand,
  moleculeStructureBondStrokeWidthCommandId,
  moleculeStructureBondStrokeWidthForCommand,
  moleculeStructureChainAngleCommandId,
  moleculeStructureChainAngleForCommand,
  objectMarkerKindCommandId,
  objectMarkerKindCommands,
  objectMarkerKindForCommand,
  objectMarkerSizeCommandId,
  objectMarkerSizeForCommand,
  textFontFamilyCommandId,
  textFontFamilyForCommand,
  textStylePatchForCommand
} from "./commands";

describe("double-bond position commands", () => {
  it("encodes every position in its command ID and rejects unknown values", () => {
    for (const value of ["left", "center", "right", "automatic"] as const) {
      expect(moleculeDoubleBondPositionForCommand(moleculeDoubleBondPositionCommandId(value))).toEqual({ value });
    }
    expect(moleculeDoubleBondPositionForCommand("molecule.structure.doubleBondPosition:set")).toBeUndefined();
  });
  it("enables multi-bond edits and disables empty selections with a reason", () => {
    expect(createDoubleBondPositionActions(2).every((action) => action.enabled && !action.disabledReason)).toBe(true);
    expect(createDoubleBondPositionActions(0).every((action) => !action.enabled && action.disabledReason === "Select a double bond")).toBe(true);
  });
});
import { allShellCommands, convertTextToAtomLabelCommandId, structureInteractive3dCommandId, structureSpin3dCommandId } from "./commands";
import type { Engine3dSidecarStatus } from "./engine3dSidecar";
import { sessionUnavailableCommandIds, withoutSessionUnavailableCommands } from "./sessionUnavailableCommands";
import { filterToolbarCustomizationCommands } from "./toolbars/toolbarCustomizationCommands";
import { editActions, fragmentAtomDrawingHotkeys, fragmentBondDrawingHotkeys, fragmentSproutCommandId, fragmentSproutCommands, fragmentSproutKindForCommand } from "./commands";
import { createPhase4Document, insertNativeSingleBondMolecule, insertNativeTextObject, getSelectedMolecule, selectDocumentObjects } from "./documentWorkflow";
import { buildAppMenuModel, flattenAppMenuCommands } from "./appMenu";
import { normalizeShortcut, parseShortcutDisplay } from "@chemdraft/shortcut-engine";
import { createLayerActions, createQuickActions } from "./commands";
import { withStandaloneDrawingToolCommands } from "./drawingTools";
import { createMainWindowShortcutCommands } from "./keyboardShortcuts";
import { desktopToolsetRegistry, getToolsetCommandSpecs, sessionAvailableRegistry } from "./toolsets";
import { elementSymbols } from "@chemdraft/chem-core";
import { defaultHoverHotkeyCommand } from "./keybindingScheme";

describe("fragment hotkey commands", () => {
  it("reserves hover element and continuation keys for any new fragment bindings", () => {
    // Existing bindings predate this guard. New bindings must also avoid both hover presets.
    const existing = new Set(["g", "u", "z", "G", "J"]);
    const elementKeys = new Set(elementSymbols.flatMap(symbol => [symbol[0].toLowerCase(), symbol[0].toUpperCase(), ...symbol.slice(1)]));
    const keys = new Set([...Object.keys(fragmentAtomDrawingHotkeys), ...Object.keys(fragmentBondDrawingHotkeys)]);
    for (const key of keys) {
      if (existing.has(key)) continue;
      expect(elementKeys.has(key), `element or continuation key ${key}`).toBe(false);
      expect(/^[0-9]$/.test(key), `numeric key ${key}`).toBe(false);
      expect(["k", "K", "+", "-"].includes(key), `ChemDraft hover key ${key}`).toBe(false);
      for (const target of ["atom", "bond"] as const) {
        const ownBinding = (target === "atom" ? fragmentAtomDrawingHotkeys : fragmentBondDrawingHotkeys)[key];
        const resolved = defaultHoverHotkeyCommand(target, key);
        expect(resolved === undefined || resolved === ownBinding, `compatibility hover key ${key}`).toBe(true);
      }
      expect(!(key in fragmentAtomDrawingHotkeys && key in fragmentBondDrawingHotkeys), `duplicate fragment key ${key}`).toBe(true);
    }
  });
  it("keeps every fragment key free of tool/command shortcuts", () => {
    const document = createPhase4Document();
    const commands = createMainWindowShortcutCommands({
      quickActions: createQuickActions(document, undefined),
      layerActions: createLayerActions(document),
      toolCommandSpecs: withStandaloneDrawingToolCommands(getToolsetCommandSpecs(desktopToolsetRegistry))
    });
    for (const platform of ["macos", "windows"] as const) {
      const bindings = commands.flatMap(command => {
        const shortcut = command.shortcut ?? command.defaultShortcut;
        return shortcut ? [normalizeShortcut({ commandId: command.id, keys: parseShortcutDisplay(shortcut) }, platform)] : [];
      });
      const keys = new Set([...Object.keys(fragmentAtomDrawingHotkeys), ...Object.keys(fragmentBondDrawingHotkeys), ".", "v"]);
      for (const key of keys) {
        const fragment = normalizeShortcut({ commandId: "fragment", keys: /^[A-Z]$/.test(key) ? ["Shift", key] : [key] }, platform);
        expect(bindings.filter(binding => binding.key === fragment.key &&
          binding.modifiers.join("+") === fragment.modifiers.join("+")), `${platform}, ${key}`).toEqual([]);
      }
    }
  });

  it("registers every atom and bond action and encodes each fragment in its command id", () => {
    const registered = new Set(editActions.map(command => command.id));
    for (const id of [...Object.values(fragmentAtomDrawingHotkeys), ...Object.values(fragmentBondDrawingHotkeys)]) {
      expect(registered.has(id)).toBe(true);
    }
    for (const [kind] of fragmentSproutCommands) {
      expect(fragmentSproutKindForCommand(fragmentSproutCommandId(kind))).toBe(kind);
    }
    expect(fragmentSproutKindForCommand("atom.sproutFragmentAtHoveredAtom.unknown")).toBeUndefined();
  });
});

describe("Convert Text to Atom Label command", () => {
  const spec = (document: ReturnType<typeof createPhase4Document>) =>
    allShellCommands(document).find((command) => command.id === convertTextToAtomLabelCommandId)!;

  it("is registered and enabled for one qualifying text box", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const atom = getSelectedMolecule(base)!.atoms[1]!;
    const document = insertNativeTextObject(base, { x: atom.x, y: atom.y + 15 }, "OMe");
    expect(spec(document)).toMatchObject({ title: "Convert Text to Atom Label", enabled: true });
    expect(spec(document).disabledReason).toBeUndefined();
  });

  it("gives a disabled reason for no text, multiple selections, distant text, and rejected labels", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const atom = getSelectedMolecule(base)!.atoms[1]!;
    const distant = insertNativeTextObject(base, { x: 100, y: 100 }, "OMe");
    const empty = insertNativeTextObject(base, atom, "   ");
    const multiple = selectDocumentObjects(distant, distant.pages[0].id, distant.pages[0].objects.map((object) => object.id));
    for (const document of [base, distant, empty, multiple]) {
      expect(spec(document).enabled).toBe(false);
      expect(spec(document).disabledReason).toBeTruthy();
    }
    expect(spec(distant).disabledReason).toContain("one bond length");
    expect(spec(empty).disabledReason).toBe("Atom labels cannot be empty");
  });

  it("appears next to structure cleanup and reflects availability in the browser menu", () => {
    for (const enabled of [true, false]) {
      const model = buildAppMenuModel({ rulersVisible: false, crosshairsVisible: false, canUndo: false, canRedo: false,
        hasSelection: enabled, hasSelectedMolecule: false, toolbars: [], canConvertTextToAtomLabel: enabled });
      const structure = model.find((section) => section.id === "structure")!;
      expect(flattenAppMenuCommands([structure])[1]).toMatchObject({ commandId: convertTextToAtomLabelCommandId, enabled });
    }
  });
});

describe("Arrow marker commands", () => {
  it("round-trips every marker kind command for both ends", () => {
    for (const command of objectMarkerKindCommands) {
      expect(objectMarkerKindCommandId(command.markerId, command.kind)).toBe(command.id);
      expect(objectMarkerKindForCommand(command.id)).toEqual({ markerId: command.markerId, kind: command.kind });
    }
    expect(objectMarkerKindForCommand("object.marker.end.kind.swirl")).toBeUndefined();
  });

  it("canonicalizes and strictly parses the head size command", () => {
    expect(objectMarkerSizeCommandId(24)).toBe("object.marker.size:24");
    expect(objectMarkerSizeForCommand("object.marker.size:24")).toEqual({ value: 24 });
    // Out of the 4–96 handle range or malformed → not a marker size command.
    expect(objectMarkerSizeForCommand("object.marker.size:0")).toBeUndefined();
    expect(objectMarkerSizeForCommand("object.marker.size:120")).toBeUndefined();
    expect(objectMarkerSizeForCommand("object.marker.size:16px")).toBeUndefined();
  });
});

describe("Molecule Inspector commands", () => {
  it("canonicalizes and strictly parses Structure numeric commands", () => {
    expect(moleculeStructureBondLengthCommandId(96.123456)).toBe("molecule.structure.bondLength:96.123");
    expect(moleculeStructureBondLengthForCommand("molecule.structure.bondLength:96.123")).toEqual({ value: 96.123 });
    expect(moleculeStructureBondStrokeWidthCommandId(2)).toBe("molecule.structure.bondStrokeWidth:2");
    expect(moleculeStructureBondStrokeWidthForCommand("molecule.structure.bondStrokeWidth:2")).toEqual({ value: 2 });
    expect(moleculeStructureChainAngleCommandId(119.999)).toBe("molecule.structure.chainAngle:119.999");
    expect(moleculeStructureChainAngleForCommand("molecule.structure.chainAngle:119.999")).toEqual({ value: 119.999 });
    expect(moleculeStructureBondBoldWidthCommandId(2.01)).toBe("molecule.structure.bondBoldWidth:2.01");
    expect(moleculeStructureBondBoldWidthForCommand("molecule.structure.bondBoldWidth:2.01")).toEqual({ value: 2.01 });
    expect(moleculeStructureBondSpacingPercentCommandId(18)).toBe("molecule.structure.bondSpacingPercent:18");
    expect(moleculeStructureBondSpacingPercentForCommand("molecule.structure.bondSpacingPercent:18")).toEqual({ value: 18 });
    expect(moleculeStructureBondHashSpacingCommandId(2.49)).toBe("molecule.structure.bondHashSpacing:2.49");
    expect(moleculeStructureBondHashSpacingForCommand("molecule.structure.bondHashSpacing:2.49")).toEqual({ value: 2.49 });
    expect(moleculeStructureBondLengthForCommand("molecule.structure.bondLength:0")).toBeUndefined();
    expect(moleculeStructureBondLengthForCommand("molecule.structure.bondLength:999")).toBeUndefined();
    expect(moleculeStructureChainAngleForCommand("molecule.structure.chainAngle:180")).toBeUndefined();
    expect(moleculeStructureBondSpacingPercentForCommand("molecule.structure.bondSpacingPercent:0")).toBeUndefined();
    expect(moleculeStructureBondStrokeWidthForCommand("molecule.structure.bondStrokeWidth:2px")).toBeUndefined();
  });

  it("strictly parses Structure enum commands", () => {
    expect(moleculeStructureBondLineCapCommandId("round")).toBe("molecule.structure.bondLineCap:round");
    expect(moleculeStructureBondLineCapForCommand("molecule.structure.bondLineCap:round")).toEqual({ value: "round" });
    expect(moleculeStructureBondLineCapForCommand("molecule.structure.bondLineCap:triangle")).toBeUndefined();
    expect(moleculeStructureBondSpacingModeCommandId("percent")).toBe("molecule.structure.bondSpacingMode:percent");
    expect(moleculeStructureBondSpacingModeForCommand("molecule.structure.bondSpacingMode:percent")).toEqual({
      value: "percent"
    });
    expect(moleculeStructureBondSpacingModeForCommand("molecule.structure.bondSpacingMode:relative")).toBeUndefined();
  });

  it("keeps Structure indicator commands explicit", () => {
    expect(moleculeStructureAtomEnhancedStereochemistryCommandId(false)).toBe(
      "molecule.structure.atomIndicators.enhancedStereochemistry:false"
    );
    expect(moleculeStructureAtomEnhancedStereochemistryForCommand(
      "molecule.structure.atomIndicators.enhancedStereochemistry:false"
    )).toEqual({ value: false });
    expect(moleculeStructureBondReactionIndicatorsCommandId(true)).toBe(
      "molecule.structure.bondIndicators.reaction:true"
    );
    expect(moleculeStructureBondReactionIndicatorsForCommand(
      "molecule.structure.bondIndicators.reaction:true"
    )).toEqual({ value: true });
    expect(moleculeStructureBondReactionIndicatorsForCommand(
      "molecule.structure.bondIndicators.reaction:toggle"
    )).toBeUndefined();
  });

  it("keeps the atom-label Background control reversible (Transparent <-> Solid)", () => {
    const transparent = moleculeAtomLabelBackgroundColorCommandId("transparent");

    // Selecting Transparent commits the transparent background.
    expect(moleculeAtomLabelBackgroundCommandId("transparent", "#123456", "#abcdef")).toBe(transparent);

    // Solid with a live color keeps that color.
    expect(moleculeAtomLabelBackgroundCommandId("solid", "#ff0000", "#abcdef")).toBe(
      moleculeAtomLabelBackgroundColorCommandId("#ff0000")
    );

    // Regression: Solid while currently transparent must NOT stay transparent; it
    // restores the last remembered solid color instead.
    const restored = moleculeAtomLabelBackgroundCommandId("solid", "transparent", "#123456");
    expect(restored).toBe(moleculeAtomLabelBackgroundColorCommandId("#123456"));
    expect(restored).not.toBe(transparent);

    // No live or remembered color falls back to a white solid, never transparent.
    const fallback = moleculeAtomLabelBackgroundCommandId("solid", "transparent", undefined);
    expect(fallback).toBe(moleculeAtomLabelBackgroundColorCommandId("#ffffff"));
    expect(fallback).not.toBe(transparent);
  });

  it("encodes arbitrary font families and atom-label font faces", () => {
    const familyCommand = moleculeAtomLabelFontFamilyCommandId("Avenir Next Condensed");

    expect(familyCommand).toBe("molecule.atomLabel.fontFamily:Avenir%20Next%20Condensed");
    expect(moleculeAtomLabelFontFamilyForCommand(familyCommand)).toEqual({ fontFamily: "Avenir Next Condensed" });
    expect(moleculeAtomLabelFontFaceCommandId(700, "italic")).toBe("molecule.atomLabel.fontFace:700:italic");
    expect(moleculeAtomLabelFontFaceForCommand("molecule.atomLabel.fontFace:700:italic")).toEqual({
      weight: 700,
      style: "italic"
    });
    expect(moleculeAtomLabelFontFaceForCommand("molecule.atomLabel.fontFace:0:italic")).toBeUndefined();
    expect(moleculeAtomLabelFontFaceForCommand("molecule.atomLabel.fontFace:700:oblique")).toBeUndefined();
  });

  it("applies any installed system font to text objects via a dynamic command id", () => {
    const command = textFontFamilyCommandId("PT Sans Narrow");

    expect(command).toBe("text.font.family:PT%20Sans%20Narrow");
    expect(textFontFamilyForCommand(command)).toEqual({ fontFamily: "PT Sans Narrow" });
    // Malformed or control-character payloads are rejected rather than corrupting the style.
    expect(textFontFamilyForCommand("text.font.family:%00bad")).toBeUndefined();
    expect(textFontFamilyForCommand("text.color.custom.ff0000")).toBeUndefined();

    // The dynamic id resolves through the same text-style patch the toolbar dispatches.
    expect(textStylePatchForCommand(command)).toEqual({ fontFamily: "PT Sans Narrow" });
    // The four legacy presets keep applying their full font stacks unchanged.
    expect(textStylePatchForCommand("text.font.times")).toEqual({
      fontFamily: "Times New Roman, Times, serif"
    });
  });

  it("keeps atom-label alignment, placement, and display toggles explicit", () => {
    expect(moleculeAtomLabelAlignmentCommandId("center")).toBe("molecule.atomLabel.alignment:center");
    expect(moleculeAtomLabelAlignmentForCommand("molecule.atomLabel.alignment:center")).toEqual({ value: "center" });
    expect(moleculeAtomLabelAlignmentForCommand("molecule.atomLabel.alignment:flush-left")).toBeUndefined();
    expect(moleculeAtomLabelPlacementCommandId("above")).toBe("molecule.atomLabel.placement:above");
    expect(moleculeAtomLabelPlacementForCommand("molecule.atomLabel.placement:above")).toEqual({ value: "above" });
    expect(moleculeAtomLabelShowTerminalCarbonsCommandId(true)).toBe("molecule.atomLabel.showTerminalCarbons:true");
    expect(moleculeAtomLabelShowTerminalCarbonsForCommand("molecule.atomLabel.showTerminalCarbons:true")).toEqual({
      value: true
    });
    expect(moleculeAtomLabelHideImplicitHydrogensCommandId(false)).toBe("molecule.atomLabel.hideImplicitHydrogens:false");
    expect(moleculeAtomLabelHideImplicitHydrogensForCommand("molecule.atomLabel.hideImplicitHydrogens:false")).toEqual({
      value: false
    });
    expect(moleculeAtomLabelHideImplicitHydrogensForCommand("molecule.atomLabel.hideImplicitHydrogens:toggle")).toBeUndefined();
  });
});

describe("Interactive 3D availability", () => {
  const commands = (sidecar?: Engine3dSidecarStatus, desktop = true) =>
    allShellCommands(createPhase4Document(), undefined, { unavailableCommandIds: sessionUnavailableCommandIds(sidecar, desktop) });
  const sidecar = (available: boolean): Engine3dSidecarStatus => ({
    available, protocolVersion: 2, source: available ? "bundled" : "missing",
    bundledBinaryName: "avogadro3d.wasm", targetTriple: "x86_64-unknown-linux-gnu"
  });

  it("stays enabled when the sidecar can run, or while the desktop shell has not answered yet", () => {
    for (const status of [sidecar(true), undefined]) {
      const spec = commands(status).find((command) => command.id === structureInteractive3dCommandId)!;
      expect(spec).toMatchObject({ title: "Interactive 3D Workspace" });
      expect(spec.enabled).not.toBe(false);
      expect(spec.disabledReason).toBeUndefined();
    }
  });

  // Changed from "is disabled with the sidecar's reason": AGENTS.md §10 removes a tool the build
  // cannot provide for the whole session; disabledReason is only for transient state.
  it("is left out, not disabled, when this build has no runnable sidecar; Spin 3D stays", () => {
    const ids = commands(sidecar(false)).map((command) => command.id);
    expect(ids).not.toContain(structureInteractive3dCommandId);
    expect(ids).toContain(structureSpin3dCommandId);
    expect(sessionUnavailableCommandIds(sidecar(false), true)).toEqual(new Set([structureInteractive3dCommandId]));
    expect(sessionUnavailableCommandIds(sidecar(true), true).size).toBe(0);
    expect(sessionUnavailableCommandIds(undefined, true).size).toBe(0);
  });

  it("is left out of the browser build, which has no desktop bridge and so no sidecar", () => {
    const ids = commands(undefined, false).map((command) => command.id);
    expect(ids).not.toContain(structureInteractive3dCommandId);
    expect(ids).toContain(structureSpin3dCommandId);
    expect(sessionUnavailableCommandIds(undefined, false)).toEqual(new Set([structureInteractive3dCommandId]));
    // With no Tauri globals (this test host), detection reports the browser build.
    expect(sessionUnavailableCommandIds(undefined)).toEqual(new Set([structureInteractive3dCommandId]));
  });

  it("is left out of the displayed toolbars without touching the shipped registry", () => {
    const unavailable = sessionUnavailableCommandIds(sidecar(false), true);
    const shown = sessionAvailableRegistry(desktopToolsetRegistry, unavailable);
    const commandIds = (registry: typeof desktopToolsetRegistry) => registry.listToolsets().flatMap(toolset =>
      toolset.groups.flatMap(group => group.items.flatMap(item => [
        ...(item.primary?.type === "command" ? [item.primary.commandId] : []),
        ...(item.submenu?.items.map(entry => entry.commandId) ?? [])
      ])));
    expect(commandIds(desktopToolsetRegistry)).toContain(structureInteractive3dCommandId);
    expect(commandIds(shown)).not.toContain(structureInteractive3dCommandId);
    expect(commandIds(shown)).toContain(structureSpin3dCommandId);
    expect(sessionAvailableRegistry(desktopToolsetRegistry, new Set())).toBe(desktopToolsetRegistry);
    // Customize gallery: built from the shell commands, so it never offers the tool either.
    expect(filterToolbarCustomizationCommands(commands(sidecar(false)), { enabled: true }).map(command => command.id))
      .not.toContain(structureInteractive3dCommandId);
  });

  it("is filtered out of command lists built before the sidecar status was known", () => {
    // A palette's fallback specs come from allShellCommands with no session filter.
    const fallback = commands(sidecar(true));
    expect(fallback.map(command => command.id)).toContain(structureInteractive3dCommandId);
    const shown = withoutSessionUnavailableCommands(fallback, sessionUnavailableCommandIds(sidecar(false), true));
    expect(shown.map(command => command.id)).not.toContain(structureInteractive3dCommandId);
    expect(shown.map(command => command.id)).toContain(structureSpin3dCommandId);
    expect(filterToolbarCustomizationCommands(shown, { enabled: true }).map(command => command.id))
      .not.toContain(structureInteractive3dCommandId);
    expect(withoutSessionUnavailableCommands(fallback, new Set())).toBe(fallback);
  });
});
