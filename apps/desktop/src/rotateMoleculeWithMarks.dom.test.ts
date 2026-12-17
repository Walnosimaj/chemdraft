// @vitest-environment jsdom
// 1.2.3 (Windows report, both platforms): "Rotate molecule…" vanished from the right-click menu, and
// was disabled after Select All, once the molecule carried a charge, radical or lone-pair mark. Since
// #483 a molecule's own marks join its selection, and the rotate command still asked for exactly one
// selected object. It now reads the selection with `singleMoleculeTransformSelection`: one molecule plus
// only marks the rotation cascade carries (its own owner rule, `atomOwnedMarksForTransform`) is that
// molecule, and the rotation carries the marks. A mark the cascade would leave behind (a stale stored
// anchor, a floating mark, an anchor to a missing atom) keeps the command refused.
import { posix as posixPath, win32 as win32Path } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import {
  applyPatch, applyPatches, moleculeToMolfileV3000, serializeDocument, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject,
  type MoleculeAtom, type MoleculeBond, type MoleculeObject, type Point, type TextObject
} from "@chemdraft/chem-core";
import { ChemDraftObjectTags, decodeBase64UrlUtf8 } from "@chemdraft/cdx-compat";
// The parser belongs to cdx-compat, not the desktop app; this path follows per-package module folders.
import { XMLParser } from "../../../packages/cdx-compat/node_modules/fast-xml-parser";
import { cdxElementFromOrderedTree, type CdxElement } from "../../../packages/cdx-compat/src/cdxBinary";
import { moleculeSelectionBounds, nativeBondOrderResolution, transformPointForObject } from "@chemdraft/layout-engine";
import {
  nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles, phase4Timestamp, stereoPerceptionMolfile
} from "@chemdraft/document-workflow-core";
import { compositionFromRdkitJson, ensureRdkit, resetRdkitForTesting, type RdkitJson } from "@chemdraft/rdkit-adapter";
import { MainWindow } from "./MainWindow";
import { createLayerActions, createQuickActions } from "./commands";
import * as workflow from "./documentWorkflow";
import { DOM_COMMAND_EVENT, isDesktopRuntime } from "./window-manager";
import type { NativeElectronMarkSpec } from "./documentWorkflow";
import type { AgentSnapshot } from "./agentBridge";
import {
  createDesktopShortcutRegistry, createMainWindowShortcutCommands, defaultClipboardShortcut, enableLastDocumentCloseAction
} from "./keyboardShortcuts";
import { applyKeybindingSchemeToCommands } from "./keybindingScheme";
import { withStandaloneDrawingToolCommands } from "./drawingTools";
import { compoundLayoutRegistry, getToolsetCommandSpecs, sessionAvailableRegistry } from "./toolsets";
import { createToolbarCatalog } from "./toolbars/toolbarCatalog";
import { loadCompoundLayoutSettings } from "./compoundLayoutSettings";
import { sessionUnavailableCommandIds } from "./sessionUnavailableCommands";
import { KEYBINDING_SCHEME, loadKeybindingSettings } from "./keybindingSettings";
import type { KeyboardEventLike, ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  distantAttachedElectronMarkFixture, dropMark, dropMolecule, electronMarkDropFixture
} from "./testSupport/electronMarkDropFixture";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { farFromEveryAtom, nearBenzeneAtom, staleAnchorDrawing } from "./testSupport/staleAnchorDrawing";
import { PRESERVE_CHEMISTRY, policyChemistryRefusals, preserveChemistry } from "./commitChemistryGuard";
import { relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import {
  electronMarkDrawing, storedMarkView, type ElectronMarkAngle
} from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";

// The window opens in the browser runtime. Save flips `isDesktopRuntime` on for its own call so the
// desktop save route writes through `writeTextFile`, which these tests capture instead of a disk.
const nativeIo = vi.hoisted(() => {
  const writes: Array<{ path: string; contents: string }> = [];
  return { desktop: false, writes };
});
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(), isDesktopRuntime: () => nativeIo.desktop
}));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(),
  writeTextFile: async (path: string | URL, contents: string) => { nativeIo.writes.push({ path: String(path), contents }); }
}));

// The mounted keydown handler hands a resolved clipboard chord to the system clipboard without
// canceling it (it asks `shouldLetSystemClipboardHandleCommand` only when its registry and
// `defaultClipboardShortcut` agree). This pass-through records the command ids it is asked about, so
// driveCut can see which command the mounted window resolved; it changes no behavior.
const systemClipboardQueries = vi.hoisted((): string[] => []);
vi.mock("./documentWindow/clipboard/selectionClipboardPlacement", async original => {
  const actual = await original<typeof import("./documentWindow/clipboard/selectionClipboardPlacement")>();
  return {
    ...actual,
    shouldLetSystemClipboardHandleCommand: (commandId: string) => {
      systemClipboardQueries.push(commandId);
      return actual.shouldLetSystemClipboardHandleCommand(commandId);
    }
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

const markCases: Array<[string, NativeElectronMarkSpec]> = [
  ["charge", { kind: "charge", charge: 1 }],
  ["radical", { kind: "radical-dot" }],
  ["lone-pair", { kind: "lone-pair" }]
];

/** Boc-glycine with one mark on N, selected together with that mark (as #483 leaves it after placement). */
function markedDrawing(spec: NativeElectronMarkSpec, selected: "molecule-and-mark" | "none" = "molecule-and-mark") {
  const { document } = electronMarkDropFixture(spec);
  const molecule = document.pages[0].objects.find(object => object.type === "molecule") as MoleculeObject;
  const mark = document.pages[0].objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
  expect(mark.anchor).toMatchObject({ kind: "atom", objectId: molecule.id });
  const ids = selected === "none" ? [] : [molecule.id, mark.id];
  return { document: workflow.selectDocumentObjects(document, document.pages[0].id, ids), moleculeId: molecule.id, markId: mark.id };
}

const rotateAction = (document: ChemDraftDocument) =>
  createLayerActions(document).find(action => action.id === "layout.rotateMolecule")!;
const REFUSED = { enabled: false, disabledReason: "Select one whole molecule with editable atoms" };
const ADMITTED = { enabled: true, disabledReason: undefined };

describe.each(["macos", "windows"] as const)("Rotate molecule with the molecule's own marks (%s)", platform => {
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  let container: HTMLDivElement;
  let root: Root;
  const pointerMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  const pointerDescriptors = pointerMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));
  beforeEach(() => {
    Object.defineProperty(navigator, "platform", { configurable: true, value: platform === "macos" ? "MacIntel" : "Win32" });
    for (const method of pointerMethods) {
      Object.defineProperty(Element.prototype, method, { configurable: true,
        value: method === "hasPointerCapture" ? () => false : () => {} });
    }
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform); else Reflect.deleteProperty(navigator, "platform");
    delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    pointerMethods.forEach((method, index) => {
      const descriptor = pointerDescriptors[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
  });
  async function mount(doc: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: doc, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: false, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({})
    });
  }
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const objectById = <T>(id: string) => snapshot().pages[0].objects.find(object => object.id === id) as T;
  const status = () => container.querySelector("[data-status-message]")?.textContent;
  const angleInput = () => container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
  async function command(commandId: string) {
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  }
  async function rightClickMolecule(moleculeId: string) {
    const molecule = objectById<MoleculeObject>(moleculeId);
    const atom = molecule.atoms[0];
    const scale = (window.__CHEMDRAFT_AGENT__!.snapshot().viewport as { scale: number }).scale;
    await act(async () => container.querySelector(`.native-molecule-object[data-object-id="${moleculeId}"]`)!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true,
        button: 2, clientX: atom.x * scale, clientY: atom.y * scale })));
  }
  async function angle(degrees: string) {
    const input = angleInput()!;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, degrees);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function keep() {
    await act(async () => container.querySelector("[data-rotation-input-popover]")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it.each(markCases)("right-click on a molecule carrying its own %s mark offers Rotate molecule", async (_name, spec) => {
    const { document, moleculeId, markId } = markedDrawing(spec);
    await mount(document);
    await rightClickMolecule(moleculeId);
    // The right-click keeps the molecule and its mark selected (the reported state).
    expect(new Set(snapshot().selection.objectIds)).toEqual(new Set([moleculeId, markId]));
    const item = container.querySelector('[data-command-id="layout.rotateMolecule"]');
    expect(item).not.toBeNull();
    await act(async () => item!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(angleInput()).not.toBeNull();
  });

  it.each(markCases)("Select All on a molecule carrying its own %s mark enables Rotate molecule", async (_name, spec) => {
    const { document, moleculeId, markId } = markedDrawing(spec, "none");
    await mount(document);
    await command("edit.selectAll");
    expect(new Set(snapshot().selection.objectIds)).toEqual(new Set([moleculeId, markId]));
    expect(rotateAction(snapshot())).toMatchObject({ enabled: true, disabledReason: undefined });
    await command("layout.rotateMolecule");
    expect(angleInput()).not.toBeNull();
    expect(status()).toBe("Z rotation entry");
  });

  it.each(markCases)("rotates the %s mark rigidly with its atom, keeps the chemistry, and undoes in one step", async (_name, spec) => {
    const { document, moleculeId, markId } = markedDrawing(spec);
    await mount(document);
    const before = snapshot();
    const moleculeBefore = objectById<MoleculeObject>(moleculeId), markBefore = objectById<ElectronMarkObject>(markId);
    await command("layout.rotateMolecule");
    await angle("90");
    await keep();
    const after = snapshot();
    const moleculeAfter = objectById<MoleculeObject>(moleculeId), markAfter = objectById<ElectronMarkObject>(markId);

    // The molecule turned by 90° as one rigid piece.
    const atomPoint = (molecule: MoleculeObject, atomId: string) =>
      transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === atomId)!);
    const [a0, a1] = [moleculeBefore.atoms[0].id, moleculeBefore.atoms[1].id];
    const direction = (molecule: MoleculeObject) => {
      const p = atomPoint(molecule, a0), q = atomPoint(molecule, a1);
      return Math.atan2(q.y - p.y, q.x - p.x);
    };
    const turn = direction(moleculeAfter) - direction(moleculeBefore);
    expect(((turn * 180 / Math.PI - 90) % 360 + 540) % 360 - 180).toBeCloseTo(0, 6);

    // The mark stays linked to the same atom, and its offset from that atom turned by the same angle.
    expect(markAfter.anchor).toEqual(markBefore.anchor);
    const atomId = markBefore.anchor.atomId!;
    const offset = (molecule: MoleculeObject, mark: ElectronMarkObject) => {
      const center = workflow.nativeChargeMarkCenter(mark), atom = atomPoint(molecule, atomId);
      return { x: center.x - atom.x, y: center.y - atom.y };
    };
    const o0 = offset(moleculeBefore, markBefore), o1 = offset(moleculeAfter, markAfter);
    expect(Math.hypot(o0.x, o0.y)).toBeGreaterThan(1);
    expect(o1.x).toBeCloseTo(o0.x * Math.cos(turn) - o0.y * Math.sin(turn), 4);
    expect(o1.y).toBeCloseTo(o0.x * Math.sin(turn) + o0.y * Math.cos(turn), 4);
    // The mark's own angle (a lone pair's orientation) turns with it; its size is unchanged.
    expect(((markAfter.rotation - markBefore.rotation - 90) % 360 + 540) % 360 - 180).toBeCloseTo(0, 4);
    expect([markAfter.width, markAfter.height]).toEqual([markBefore.width, markBefore.height]);

    // Chemistry is unchanged: canonical SMILES, total charge, every atom's charge and radicals.
    const canonical = (molecule: MoleculeObject) => Molecule.fromMolfile(stereoPerceptionMolfile(molecule)).toIsomericSmiles();
    expect(canonical(moleculeAfter)).toBe(canonical(moleculeBefore));
    expect(moleculeAfter.chemistry).toEqual(moleculeBefore.chemistry);
    expect(moleculeAfter.atoms.map(({ x, y, ...atom }) => atom)).toEqual(moleculeBefore.atoms.map(({ x, y, ...atom }) => atom));
    expect(moleculeAfter.bonds).toEqual(moleculeBefore.bonds);
    expect({ markKind: markAfter.markKind, charge: markAfter.charge, radical: markAfter.radical })
      .toEqual({ markKind: markBefore.markKind, charge: markBefore.charge, radical: markBefore.radical });
    expect(after.pages[0].objects.map(object => object.id)).toEqual(before.pages[0].objects.map(object => object.id));
    expect(new Set(after.selection.objectIds)).toEqual(new Set([moleculeId, markId]));

    // One undo restores the molecule and its mark exactly; one redo brings the rotation back.
    await command("edit.undo");
    expect(snapshot().pages[0].objects).toEqual(before.pages[0].objects);
    expect(status()).toBe("Undid Rotate molecule");
    await command("edit.redo");
    expect(snapshot().pages[0].objects).toEqual(after.pages[0].objects);
  });

  it("cancels the rotation entry and leaves the molecule and its mark as they were", async () => {
    const { document, moleculeId } = markedDrawing({ kind: "charge", charge: 1 });
    await mount(document);
    const before = snapshot().pages[0].objects;
    await command("layout.rotateMolecule");
    await angle("47");
    expect(objectById<MoleculeObject>(moleculeId).atoms).not.toEqual((before.find(o => o.id === moleculeId) as MoleculeObject).atoms);
    await act(async () => container.querySelector('[aria-label="Cancel rotation entry"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(snapshot().pages[0].objects).toEqual(before);
  });

  /** The marked glycine plus a benzene, a text and an arrow, none of them related to the glycine's mark. */
  function crowdedDrawing() {
    const { document: marked, moleculeId, markId } = markedDrawing({ kind: "charge", charge: 1 });
    const pageId = marked.pages[0].id;
    const second = workflow.createNativeTemplateMolecule(marked, { x: 500, y: 450 }, "benzene");
    const text = workflow.createNativeTextObject(marked, { x: 420, y: 120 }, "label");
    const arrow = workflow.createNativeReactionArrow(marked, { x: 400, y: 300 }, { x: 480, y: 300 }, "forward");
    const document = applyPatches(marked, [second, text, arrow].map(object => ({ op: "addObject", pageId, object } as const)),
      { now: phase4Timestamp });
    const select = (ids: string[]) => workflow.selectDocumentObjects(document, pageId, ids);
    return { select, moleculeId, markId, secondId: second.id, textId: text.id, arrowId: arrow.id };
  }

  it("still refuses two molecules, and a molecule with an unrelated text, arrow or another molecule's mark", async () => {
    const { select, moleculeId, markId, secondId, textId, arrowId } = crowdedDrawing();
    const refusals = [
      [moleculeId, secondId],
      [moleculeId, markId, secondId],
      [moleculeId, textId],
      [moleculeId, markId, textId],
      [moleculeId, arrowId],
      [moleculeId, markId, arrowId],
      // Another molecule's mark: the benzene cannot carry the glycine N's charge.
      [secondId, markId],
      [markId]
    ];
    for (const ids of refusals) {
      expect(rotateAction(select(ids)), ids.join(",")).toMatchObject({ enabled: false, disabledReason: "Select one whole molecule with editable atoms" });
    }

    // In the window: the menu item is absent and the command refuses, with the reason it gave before.
    for (const ids of [[moleculeId, markId, secondId], [moleculeId, markId, textId]]) {
      await act(async () => root.unmount());
      delete window.__CHEMDRAFT_AGENT__;
      root = createRoot(container);
      await mount(select(ids));
      await rightClickMolecule(moleculeId);
      expect(new Set(snapshot().selection.objectIds)).toEqual(new Set(ids));
      expect(container.querySelector('[data-command-id="layout.rotateMolecule"]')).toBeNull();
      await command("layout.rotateMolecule");
      expect(angleInput()).toBeNull();
      expect(status()).toBe("Command failed: Select one whole molecule with editable atoms");
    }
  });

  it("enables rotation for the same drawing when only the molecule and its own mark are selected", () => {
    const { select, moleculeId, markId } = crowdedDrawing();
    expect(rotateAction(select([moleculeId, markId]))).toMatchObject({ enabled: true, disabledReason: undefined });
    expect(rotateAction(select([markId, moleculeId]))).toMatchObject({ enabled: true, disabledReason: undefined });
  });
  it.each(markCases.slice(0, 2))("a stale non-explicit %s anchor follows the mark's real owner, as the rotation does", async (_name, spec) => {
    const { select, moleculeId, markId, benzeneId, owner } = staleAnchorDrawing(spec, nearBenzeneAtom);
    // The committed resolver gives the mark to the benzene atom it sits on, not to A's N.
    expect(owner?.objectId).toBe(benzeneId);
    // A plus the mark: the rotation of A would leave the mark behind, so it is refused.
    expect(rotateAction(select([moleculeId, markId]))).toMatchObject(REFUSED);
    // B plus the mark: the rotation of B carries it, so it is admitted.
    expect(rotateAction(select([benzeneId, markId]))).toMatchObject(ADMITTED);
    expect(rotateAction(select([markId, benzeneId]))).toMatchObject(ADMITTED);

    // In the window, A plus the mark: the command refuses with no angle box.
    await mount(select([moleculeId, markId]));
    await command("layout.rotateMolecule");
    expect(angleInput()).toBeNull();
    expect(status()).toBe("Command failed: Select one whole molecule with editable atoms");

    // B plus the mark: B turns 90° and the mark turns rigidly about its owner atom.
    await act(async () => root.unmount());
    delete window.__CHEMDRAFT_AGENT__;
    root = createRoot(container);
    await mount(select([benzeneId, markId]));
    const benzeneBefore = objectById<MoleculeObject>(benzeneId), markBefore = objectById<ElectronMarkObject>(markId);
    const glycineBefore = objectById<MoleculeObject>(moleculeId);
    await command("layout.rotateMolecule");
    await angle("90");
    await keep();
    const benzeneAfter = objectById<MoleculeObject>(benzeneId), markAfter = objectById<ElectronMarkObject>(markId);
    const atomPoint = (molecule: MoleculeObject) => transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === owner!.atomId)!);
    const offset = (molecule: MoleculeObject, mark: ElectronMarkObject) => {
      const center = workflow.nativeChargeMarkCenter(mark), atom = atomPoint(molecule);
      return { x: center.x - atom.x, y: center.y - atom.y };
    };
    const o0 = offset(benzeneBefore, markBefore), o1 = offset(benzeneAfter, markAfter);
    expect(Math.hypot(o0.x, o0.y)).toBeGreaterThan(1);
    expect(o1.x).toBeCloseTo(-o0.y, 4);
    expect(o1.y).toBeCloseTo(o0.x, 4);
    // Carried, it is linked to the atom it belonged to; A is untouched.
    expect(markAfter.anchor).toEqual({ kind: "atom", objectId: benzeneId, atomId: owner!.atomId });
    expect({ markKind: markAfter.markKind, charge: markAfter.charge, radical: markAfter.radical })
      .toEqual({ markKind: markBefore.markKind, charge: markBefore.charge, radical: markBefore.radical });
    expect(objectById<MoleculeObject>(moleculeId).atoms).toEqual(glycineBefore.atoms);
  });

  it.each(markCases.slice(0, 2))("refuses a molecule with a floating %s mark still anchored to it", (_name, spec) => {
    const { select, moleculeId, markId, benzeneId, owner } = staleAnchorDrawing(spec, farFromEveryAtom);
    expect(owner).toBeUndefined();
    expect(rotateAction(select([moleculeId, markId]))).toMatchObject(REFUSED);
    expect(rotateAction(select([benzeneId, markId]))).toMatchObject(REFUSED);
  });

  it.each(markCases)("refuses an explicit %s anchor that names a missing atom", (_name, spec) => {
    const { document, moleculeId, markId } = markedDrawing(spec, "none");
    const pageId = document.pages[0].id;
    const missing = applyPatch(document, { op: "updateObject", objectId: markId, changes: {
      anchor: { kind: "atom", objectId: moleculeId, atomId: "no_such_atom" }, atomAssociation: "explicit" } },
    { now: phase4Timestamp });
    expect(rotateAction(workflow.selectDocumentObjects(missing, pageId, [moleculeId, markId]))).toMatchObject(REFUSED);
    // The molecule alone still rotates.
    expect(rotateAction(workflow.selectDocumentObjects(missing, pageId, [moleculeId]))).toMatchObject(ADMITTED);
  });

  it("opens the angle box on the molecule's own frame, not the group frame that includes the mark", async () => {
    // An explicitly linked mark far from its atom makes the molecule frame and the group frame differ.
    const { document: distant } = distantAttachedElectronMarkFixture();
    const molecule = distant.pages[0].objects.find(object => object.type === "molecule") as MoleculeObject;
    const mark = distant.pages[0].objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    const document = workflow.selectDocumentObjects(distant, distant.pages[0].id, [molecule.id, mark.id]);
    expect(rotateAction(document)).toMatchObject(ADMITTED);
    await mount(document);
    await command("layout.rotateMolecule");
    expect(angleInput()).not.toBeNull();
    const layers = container.querySelectorAll<HTMLElement>(".object-transform-input-layer");
    expect(layers).toHaveLength(1);
    const px = (value: string) => Number(/^calc\((-?[\d.e+-]+)px \* var\(--page-scale\)\)$/.exec(value)?.[1]);
    const shown = { x: px(layers[0].style.left), y: px(layers[0].style.top),
      width: px(layers[0].style.width), height: px(layers[0].style.height) };

    // The molecule's transform frame (as `moleculeTransformFrameForSelection` builds it for a whole
    // molecule): its selection bounds relative to the molecule, at least 28 on each side, centred.
    const bounds = moleculeSelectionBounds(molecule);
    const width = Math.max(bounds.width, 28), height = Math.max(bounds.height, 28);
    const expected = { x: bounds.x - molecule.x + bounds.width / 2 - width / 2,
      y: bounds.y - molecule.y + bounds.height / 2 - height / 2, width, height };
    expect(shown.x).toBeCloseTo(expected.x, 6);
    expect(shown.y).toBeCloseTo(expected.y, 6);
    expect(shown.width).toBeCloseTo(expected.width, 6);
    expect(shown.height).toBeCloseTo(expected.height, 6);
    // The mark lies outside that frame, so a frame grown to the group's bounds would fail above.
    const center = workflow.nativeChargeMarkCenter(mark);
    expect(center.x > molecule.x + expected.x + expected.width || center.y > molecule.y + expected.y + expected.height).toBe(true);

    // The same frame the molecule alone opens its angle box on.
    await act(async () => root.unmount());
    delete window.__CHEMDRAFT_AGENT__;
    root = createRoot(container);
    await mount(workflow.selectDocumentObjects(distant, distant.pages[0].id, [molecule.id]));
    await command("layout.rotateMolecule");
    const alone = container.querySelector<HTMLElement>(".object-transform-input-layer")!;
    expect([alone.style.left, alone.style.top, alone.style.width, alone.style.height])
      .toEqual([layers[0].style.left, layers[0].style.top, layers[0].style.width, layers[0].style.height]);
  });

  /** Opens `drawing` through the window's file input, the real open route (it keeps stored marks). */
  async function openFile(drawing: ChemDraftDocument) {
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Open native ChemDraft document"]')!;
    expect(input).not.toBeNull();
    const file = new File([serializeDocument(drawing)], "stale-anchor.chemdraft", { type: "application/json" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await file.text(); });
    await act(async () => { await Promise.resolve(); });
  }
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  /** The consistent near stale-anchor drawing: the mark is a plain link to A's N that benzene's first atom owns. */
  function consistentNearDrawing() {
    const stale = staleAnchorDrawing({ kind: "charge", charge: 1 }, nearBenzeneAtom, undefined, { consistent: true });
    const glycine = stale.document.pages[0].objects.find(object => object.id === stale.moleculeId) as MoleculeObject;
    return { ...stale, nitrogenId: glycine.atoms[7].id };
  }

  it("refuses Spin 3D of A with the stale-anchored mark it does not carry, opened from a file, and changes nothing", async () => {
    const { select, moleculeId, markId, nitrogenId } = consistentNearDrawing();
    await mount(workflow.createPhase4Document("Empty"));
    await openFile(select([moleculeId, markId]));
    expect(new Set(snapshot().selection.objectIds)).toEqual(new Set([moleculeId, markId]));
    const opened = objectById<ElectronMarkObject>(markId);
    expect(opened.anchor).toEqual({ kind: "atom", objectId: moleculeId, atomId: nitrogenId });
    expect(opened.atomAssociation).toBeUndefined();
    const before = window.__CHEMDRAFT_AGENT__!.snapshot();
    const undoBefore = canUndo();

    await command("structure.spin3d");
    expect(status()).toBe("Spin 3D cannot keep the selected mark on an atom of this molecule. " +
      "Deselect the mark, or move it onto one of the molecule's atoms.");
    expect(container.querySelector("[data-spin3d-overlay]")).toBeNull();
    const after = window.__CHEMDRAFT_AGENT__!.snapshot();
    expect(after.document).toEqual(before.document);
    expect(after.file.dirty).toBe(before.file.dirty);
    expect(canUndo()).toBe(undoBefore);
  });

  it("rotates A alone in the same drawing opened from a file, leaves the mark, and undoes it", async () => {
    const { select, moleculeId, markId } = consistentNearDrawing();
    await mount(workflow.createPhase4Document("Empty"));
    await openFile(select([moleculeId]));
    expect(snapshot().selection.objectIds).toEqual([moleculeId]);
    const glycineBefore = objectById<MoleculeObject>(moleculeId), markBefore = objectById<ElectronMarkObject>(markId);
    await command("layout.rotateMolecule");
    await angle("31");
    await keep();
    expect(objectById<MoleculeObject>(moleculeId).atoms).not.toEqual(glycineBefore.atoms);
    const markAfter = objectById<ElectronMarkObject>(markId);
    expect([markAfter.x, markAfter.y]).toEqual([markBefore.x, markBefore.y]);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    expect(objectById<MoleculeObject>(moleculeId).atoms).toEqual(glycineBefore.atoms);
    expect(status()).toBe("Undid Rotate molecule");
  });
});

// 3D clean-up (and the engine pass of 2D Clean Up) carries the cleaned molecule's marks with its
// atoms (`carriedElectronMarkPatches`). A mark whose stale non-explicit anchor still names A but which
// the committed resolver gives to benzene B belongs to B, as it does for Rotate Molecule: cleaning up
// A must leave it on B. Captured by its stored anchor, it was re-anchored explicitly to A's N, and
// the commit funnel's chemistry guard refused the clean-up as a charge moved from B to A. Opened
// files keep stored marks (`preserveElectronMarks`), which is how this state reaches the window.
describe("clean-up of A with a stale-anchored mark that B owns", () => {
  it.each(markCases.slice(0, 2))("leaves the %s mark on B and passes the commit chemistry guard", (_name, spec) => {
    const stale = staleAnchorDrawing(spec, nearBenzeneAtom);
    expect(stale.owner?.objectId).toBe(stale.benzeneId);
    // Bend A so the clean-up has something to fix; the stored marks are kept as an opened file keeps them.
    const glycine = stale.document.pages[0].objects.find(object => object.id === stale.moleculeId) as MoleculeObject;
    const before = workflow.normalizeCommittedDocument(applyPatch(stale.document, { op: "updateObject", objectId: glycine.id,
      changes: { atoms: glycine.atoms.map((atom, index) => ({ ...atom, x: atom.x + (index % 3) * 7, y: atom.y - (index % 2) * 9 })) } },
    { now: phase4Timestamp }), { preserveElectronMarks: true });
    const markBefore = before.pages[0].objects.find(object => object.id === stale.markId) as ElectronMarkObject;
    expect(markBefore.anchor).toMatchObject({ kind: "atom", objectId: stale.moleculeId });
    expect(markBefore.atomAssociation).toBeUndefined();

    const next = workflow.applyNativeMoleculeEngineRelayout(before, stale.moleculeId, relayoutMolfile2D, { warnings: [] });
    // The commit funnel (`prepareDocumentCommit`): marks follow moved atoms, then commit normalization.
    const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY));
    const cleanedA = after.pages[0].objects.find(object => object.id === stale.moleculeId) as MoleculeObject;
    expect(cleanedA.atoms.map(atom => [atom.x, atom.y])).not.toEqual(
      (before.pages[0].objects.find(object => object.id === stale.moleculeId) as MoleculeObject).atoms.map(atom => [atom.x, atom.y]));
    // The commit funnel's check, as `commitChemistryRefusal` runs it for 3D clean-up.
    expect(policyChemistryRefusals(PRESERVE_CHEMISTRY, { before, next, after,
      normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms })).toEqual([]);
    // The mark is B's: the clean-up of A neither moves it nor re-anchors it.
    const markNext = next.pages[0].objects.find(object => object.id === stale.markId) as ElectronMarkObject;
    expect(markNext).toEqual(markBefore);
    expect(workflow.committedElectronMarkAssignments(after.pages[0]).anchorByMarkId.get(stale.markId)).toEqual(stale.owner);
  });
});

// Review claim (1.2.3): a mark lying outside its stored anchor's association radius is moved onto the
// stored atom by the carry, a silent charge move. Clean-up carries only owned marks (above), so the
// floating mark is not touched. Since 1.2.5 (lane M, stage 2) the Spin 3D rule
// (`spin3dCarriedElectronMarks`, flatten and its overlay) reads such a plain link by its commit owner
// too, so Spin leaves it where Rotate and clean-up leave it.
describe("Spin 3D leaves a far plain link where Rotate and clean-up leave it", () => {
  it.each(markCases.slice(0, 2))("%s: clean-up and the Spin 3D carry both leave it", (_name, spec) => {
    const stale = staleAnchorDrawing(spec, farFromEveryAtom);
    expect(stale.owner).toBeUndefined();
    const before = stale.document;
    const page = before.pages[0];
    const glycine = page.objects.find(object => object.id === stale.moleculeId) as MoleculeObject;
    const markBefore = page.objects.find(object => object.id === stale.markId) as ElectronMarkObject;
    const guard = (next: ChemDraftDocument) => policyChemistryRefusals(PRESERVE_CHEMISTRY, { before, next,
      after: workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY)),
      normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms });

    // Clean-up (the committed owner rule): the floating mark is not carried, and the edit commits.
    const cleaned = workflow.applyNativeMoleculeEngineRelayout(before, stale.moleculeId, relayoutMolfile2D, { warnings: [] });
    expect(cleaned.pages[0].objects.find(object => object.id === stale.markId)).toEqual(markBefore);
    expect(guard(cleaned)).toEqual([]);

    // The Spin 3D rule follows the commit owner, which is no atom: redraw A shifted and the carry
    // has no patch for the mark.
    const redrawn = { ...glycine, atoms: glycine.atoms.map(atom => ({ ...atom, x: atom.x + 15, y: atom.y + 10 })) };
    const patches = workflow.carriedElectronMarkPatches(page, glycine, redrawn);
    expect(patches.filter(patch => patch.op === "updateObject" && patch.objectId === stale.markId)).toEqual([]);
  });
});

// Review claim (1.2.3, reported for 1.2.4): when a redraw leaves a mark's atom where it was but puts
// a bond over the mark, the carry turns the mark to a clear side, and then the commit funnel's
// `followElectronMarksWithMovedAtoms` restores every mark of a STATIONARY atom to its stored spot,
// over the bond. Pinned as observed; 7f2322bb0 had the same restore (and its flatten kept the offset
// with no clear-side turn at all), so this is not a regression of 1.2.3.
describe("a stationary atom's carried mark under the commit funnel", () => {
  it("is put back over the bond that the redraw laid across it (known, 1.2.4)", () => {
    const { document } = markedDrawing({ kind: "charge", charge: 1 }, "none");
    const page = document.pages[0];
    const molecule = page.objects.find(object => object.type === "molecule") as MoleculeObject;
    const mark = page.objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    const atomId = (mark.anchor as { atomId: string }).atomId;
    const atom = molecule.atoms.find(candidate => candidate.id === atomId)!;
    const bond = molecule.bonds.find(candidate => candidate.fromAtomId === atomId || candidate.toAtomId === atomId)!;
    const neighborId = bond.fromAtomId === atomId ? bond.toAtomId : bond.fromAtomId;
    // Lay the neighbor along the atom -> mark direction, so the bond runs through the mark.
    const center = workflow.nativeChargeMarkCenter(mark), atomPoint = transformPointForObject(molecule, atom);
    const dx = center.x - atomPoint.x, dy = center.y - atomPoint.y, length = Math.hypot(dx, dy);
    const neighbor = molecule.atoms.find(candidate => candidate.id === neighborId)!;
    const scale = 40 / length;
    const redrawn = { ...molecule, atoms: molecule.atoms.map(candidate => candidate.id === neighborId
      ? { ...candidate, x: atom.x + dx * scale, y: atom.y + dy * scale } : candidate) };
    expect(redrawn.atoms.find(candidate => candidate.id === neighborId)).not.toEqual(neighbor);
    const patches = workflow.carriedElectronMarkPatches(page, molecule, redrawn);
    const next = applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: { atoms: redrawn.atoms } }, ...patches],
      { now: phase4Timestamp });
    const placed = next.pages[0].objects.find(object => object.id === mark.id) as ElectronMarkObject;
    // The carry turned the mark off the bond...
    expect([placed.x, placed.y]).not.toEqual([mark.x, mark.y]);
    // ...and the funnel restores the stationary atom's mark to its old spot, now on the bond.
    const followed = workflow.carryElectronMarksWithMovedAtoms(document, next, PRESERVE_CHEMISTRY);
    const committed = followed.pages[0].objects.find(object => object.id === mark.id) as ElectronMarkObject;
    expect([committed.x, committed.y]).toEqual([mark.x, mark.y]);
  });
});


// ---------------------------------------------------------------------------------------------------
// M-01b (1.2.5): the mark reports reproduced through a mounted window. Every mounted case starts an
// empty window (no `initialDocument`), delivers its drawing as a native file opened after mount
// (the agent bridge's hash payload, the real open route), and reads the full agent snapshot. Each
// known failure is an `it.fails` whose title names its ledger id and repair stage; its observation is
// recorded in a hook, so a broken setup fails the suite instead of passing the expected failure.
// ---------------------------------------------------------------------------------------------------

/** The two platforms these mounted cases inject (the product's shortcut platform type, without Linux). */
type Platform = Extract<ShortcutPlatform, "macos" | "windows">;
type StereoTags = { CIP_atoms?: [number, string][]; CIP_bonds?: [number, number, string][] };
interface GraphIdentity {
  smiles: string; formula: string; charge: number; radicals: number; stereo: StereoTags; atoms: number; bonds: number;
}
interface AtomChemistry { formalCharge: number; markCharge: number; hydrogens: number }

const reportAngles: readonly ElectronMarkAngle[] = [0, 37, 90, 180];
const reportPlatforms: readonly Platform[] = ["macos", "windows"];
/** Only for the asynchronous setup hooks (the RDKit load and the mounted window); read-backs run in default-timeout hooks. */
const SETUP_TIMEOUT = 60_000;

const turnAbout = (point: Point, pivot: Point, degrees: number): Point => {
  const radians = degrees * Math.PI / 180;
  const x = point.x - pivot.x, y = point.y - pivot.y;
  return { x: pivot.x + x * Math.cos(radians) - y * Math.sin(radians), y: pivot.y + x * Math.sin(radians) + y * Math.cos(radians) };
};
const pointDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const markCenterOf = (mark: ElectronMarkObject): Point => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });

function moleculeById(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === id);
  if (!found) throw new TypeError(`No molecule ${id}`);
  return found;
}
function markById(document: ChemDraftDocument, id: string): ElectronMarkObject {
  const found = document.pages[0]!.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === id);
  if (!found) throw new TypeError(`No electron mark ${id}`);
  return found;
}
const moleculesIn = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
const marksIn = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
const textsIn = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.filter((object): object is TextObject => object.type === "text");
const objectIdsIn = (document: ChemDraftDocument) => document.pages[0]!.objects.map(object => object.id);
function atomById(molecule: MoleculeObject, atomId: string): MoleculeAtom {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) throw new TypeError(`No atom ${atomId} in ${molecule.id}`);
  return atom;
}

/** A native single-bond graph with its frame turned by `rotation`. */
function plainMolecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[], rotation = 0): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y, rotation, style: {},
    atoms, bonds, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), superatoms: [], rGroups: []
  };
}
function ethane(id: string, b0: Point, b1: Point, rotation = 0): MoleculeObject {
  return plainMolecule(id, [
    { id: "b0", element: "C", x: b0.x, y: b0.y, formalCharge: 0 },
    { id: "b1", element: "C", x: b1.x, y: b1.y, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }], rotation);
}

/** Literal native record of one mark, from the shared `storedMarkView` reader. */
function storedMarkRecord(document: ChemDraftDocument, id: string): Record<string, unknown> {
  const record = storedMarkView(document)[0]!.objects.find(object => "id" in object && object.id === id);
  if (!record || record.kind !== "mark") throw new TypeError(`Missing stored mark ${id}`);
  return record;
}
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
interface StoredMarkFields {
  markKind: unknown;
  charge: unknown;
  anchor: Record<string, unknown>;
  /** Whether the literal record carries the field at all (absent differs from present with undefined). */
  hasAtomAssociation: boolean;
  atomAssociation: unknown;
}
/** Typed fields of one mark's literal native record. */
function storedMarkFields(document: ChemDraftDocument, id: string): StoredMarkFields {
  const record = storedMarkRecord(document, id);
  const anchor = record.anchor;
  if (!isPlainRecord(anchor)) throw new TypeError(`Stored mark ${id} has no anchor record`);
  return {
    markKind: record.markKind, charge: record.charge, anchor,
    hasAtomAssociation: Object.hasOwn(record, "atomAssociation"), atomAssociation: record.atomAssociation
  };
}
function xmlDescendants(node: CdxElement): CdxElement[] {
  return [node, ...node.kids.flatMap(xmlDescendants)];
}
function findNativeObject(value: unknown, id: string, type: string): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNativeObject(item, id, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isPlainRecord(value)) return undefined;
  if (value.id === id && value.type === type) return value;
  for (const child of Object.values(value)) {
    const found = findNativeObject(child, id, type);
    if (found) return found;
  }
  return undefined;
}
/** One object of the native document serialized inside saved contents (the envelope's embedded payload). */
function serializedNativeObject(contents: string, id: string, type: string): Record<string, unknown> {
  const root: CdxElement = cdxElementFromOrderedTree(new XMLParser({
    preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false
  }).parse(contents));
  const tag = xmlDescendants(root).find(node => node.name === "objecttag" && node.attrs.Name === ChemDraftObjectTags.nativeDocument);
  const encoded = tag?.attrs.Value ?? tag?.text;
  if (!encoded) throw new TypeError("The saved contents carry no embedded native document");
  const native: unknown = JSON.parse(decodeBase64UrlUtf8(encoded));
  const found = findNativeObject(native, id, type);
  if (!found) throw new TypeError(`The serialized native document has no ${type} ${id}`);
  return found;
}
/** Literal native record of one molecule, from the shared `storedMarkView` reader. */
function storedMoleculeRecord(document: ChemDraftDocument, id: string): Record<string, unknown> {
  const record = storedMarkView(document)[0]!.objects.find(object => "id" in object && object.id === id);
  if (!record || record.kind !== "molecule") throw new TypeError(`Missing stored molecule ${id}`);
  return record;
}

let rdkitModule: Awaited<ReturnType<typeof ensureRdkit>> | undefined;
function rdkitEngine() {
  if (!rdkitModule) throw new Error("RDKit is not loaded");
  return rdkitModule;
}
function regeneratedMolfile(molecule: MoleculeObject): string {
  return moleculeToMolfileV3000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
}
function readChemistry(structure: string): { identity: GraphIdentity; hydrogens: number[] } {
  const parsed = rdkitEngine().get_mol(structure);
  if (!parsed) throw new Error("RDKit could not read the structure");
  try {
    const tags = (parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags();
    const json = JSON.parse(parsed.get_json!()) as RdkitJson;
    const composition = compositionFromRdkitJson(json);
    const defaults = json.defaults?.atom?.impHs ?? 0;
    return {
      identity: {
        smiles: parsed.get_smiles!(), formula: composition.formula, charge: composition.formalCharge,
        radicals: composition.radicalElectronCount, stereo: JSON.parse(tags) as StereoTags,
        atoms: composition.atomCount, bonds: composition.bondCount
      },
      hydrogens: json.molecules[0]!.atoms.map(atom => atom.impHs ?? defaults)
    };
  } finally { parsed.delete(); }
}
/** Identity of a molecule read back from its regenerated molfile by the real engine. */
const graphIdentity = (molecule: MoleculeObject) => readChemistry(regeneratedMolfile(molecule)).identity;
const smilesIdentity = (smiles: string) => readChemistry(smiles).identity;
function atomChemistry(molecule: MoleculeObject, atomId: string): AtomChemistry {
  const index = molecule.atoms.findIndex(atom => atom.id === atomId);
  if (index < 0) throw new TypeError(`No atom ${atomId} in ${molecule.id}`);
  const atom = molecule.atoms[index]!;
  return { formalCharge: atom.formalCharge, markCharge: atom.markCharge ?? 0,
    hydrogens: readChemistry(regeneratedMolfile(molecule)).hydrogens[index]! };
}

async function settle(milliseconds = 5) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, milliseconds)); });
}
async function waitUntil(condition: () => boolean, label: string, attempts = 400) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (condition()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** One mounted document window. Page points become client points through the page rect and scale. */
interface MountedWindow {
  readonly platform: Platform;
  readonly container: HTMLDivElement;
  snapshot(): AgentSnapshot;
  document(): ChemDraftDocument;
  scale(): number;
  clientPoint(page: Point): Point;
  status(): string;
  history(): { canUndo: string | null; canRedo: string | null };
  activeTabTitle(): string | undefined;
  page(): HTMLElement;
  canvas(): HTMLElement;
  /** The element holding the active capture of `pointerId`, if any. */
  capturedTarget(pointerId: number): Element | undefined;
  command(commandId: string): Promise<void>;
  pointer(type: string, page: Point, options?: { target?: Element; pointerId?: number; buttons?: number }): Promise<MouseEvent>;
  key(init: KeyboardEventInit, target?: EventTarget): Promise<KeyboardEvent>;
  openNativeEnvelope(contents: string, path: string, displayName: string): Promise<AgentSnapshot>;
  save(): Promise<string>;
}

// The stubbed page sits away from the client origin, so the page-to-client conversion is exercised.
const PAGE_ORIGIN: Point = { x: 40, y: 30 };

async function withMountedWindow<T>(platform: Platform, body: (window: MountedWindow) => Promise<T>): Promise<T> {
  const captureMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  const captureDescriptors = captureMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));
  // The active capture per pointer, as a browser keeps it: one owner per pointer id, moved by a later
  // capture, cleared by the owner's release, by a removed owner and after pointerup or pointercancel.
  const activeCaptures = new Map<number, Element>();
  const captureOwner = (pointerId: number): Element | undefined => {
    const owner = activeCaptures.get(pointerId);
    if (owner && !owner.isConnected) activeCaptures.delete(pointerId);
    return activeCaptures.get(pointerId);
  };
  const captureDouble: Record<(typeof captureMethods)[number], (this: Element, pointerId: number) => unknown> = {
    setPointerCapture(pointerId) { activeCaptures.set(pointerId, this); },
    releasePointerCapture(pointerId) { if (captureOwner(pointerId) === this) activeCaptures.delete(pointerId); },
    hasPointerCapture(pointerId) { return captureOwner(pointerId) === this; }
  };
  for (const method of captureMethods) {
    Object.defineProperty(Element.prototype, method, { configurable: true, value: captureDouble[method] });
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  window.history.replaceState(null, "", "/?agentBridge=1");
  nativeIo.desktop = false;
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const snapshot = (): AgentSnapshot => {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) throw new Error("The agent bridge is not installed");
    return bridge.snapshot();
  };
  const scale = (): number => {
    const viewport: unknown = snapshot().viewport;
    if (typeof viewport !== "object" || viewport === null || !("scale" in viewport) || typeof viewport.scale !== "number") {
      throw new TypeError("The agent viewport has no scale");
    }
    return viewport.scale;
  };
  const page = (): HTMLElement => {
    const element = host.querySelector<HTMLElement>(".page");
    if (!element) throw new Error("No mounted .page");
    return element;
  };
  const canvas = (): HTMLElement => {
    const element = host.querySelector<HTMLElement>(".canvas-region");
    if (!element) throw new Error("No mounted .canvas-region");
    return element;
  };
  const stubGeometry = () => {
    const current = window.__CHEMDRAFT_AGENT__ ? snapshot() : undefined;
    const factor = current ? scale() : 1;
    const width = (current?.page.width ?? 792) * factor, height = (current?.page.height ?? 612) * factor;
    const pageRect = { x: PAGE_ORIGIN.x, y: PAGE_ORIGIN.y, left: PAGE_ORIGIN.x, top: PAGE_ORIGIN.y,
      right: PAGE_ORIGIN.x + width, bottom: PAGE_ORIGIN.y + height, width, height, toJSON: () => ({}) };
    const canvasRect = { x: 0, y: 0, left: 0, top: 0, right: width + 2 * PAGE_ORIGIN.x, bottom: height + 2 * PAGE_ORIGIN.y,
      width: width + 2 * PAGE_ORIGIN.x, height: height + 2 * PAGE_ORIGIN.y, toJSON: () => ({}) };
    const pageElement = host.querySelector<HTMLElement>(".page");
    if (pageElement) pageElement.getBoundingClientRect = () => pageRect;
    const canvasElement = host.querySelector<HTMLElement>(".canvas-region");
    if (canvasElement) canvasElement.getBoundingClientRect = () => canvasRect;
  };
  const clientPoint = (point: Point): Point => {
    const rect = page().getBoundingClientRect();
    const factor = scale();
    return { x: rect.left + point.x * factor, y: rect.top + point.y * factor };
  };
  const activeTabTitle = () => [...host.querySelectorAll('[role="tab"]')]
    .find(tab => tab.getAttribute("aria-selected") === "true")?.textContent ?? undefined;
  const command = async (commandId: string) => {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
    stubGeometry();
  };
  const mounted: MountedWindow = {
    platform,
    container: host,
    snapshot,
    document: () => snapshot().document,
    scale,
    clientPoint,
    status: () => host.querySelector("[data-status-message]")?.textContent ?? "",
    history: () => {
      const main = host.querySelector("main");
      return { canUndo: main?.getAttribute("data-can-undo") ?? null, canRedo: main?.getAttribute("data-can-redo") ?? null };
    },
    activeTabTitle,
    page,
    canvas,
    capturedTarget: captureOwner,
    command,
    async pointer(type, point, options = {}) {
      const client = clientPoint(point);
      const buttons = options.buttons ?? (type === "pointerdown" ? 1 : 0);
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: client.x, clientY: client.y });
      Object.defineProperties(event, {
        pointerId: { value: options.pointerId ?? 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true }
      });
      await act(async () => { (options.target ?? page()).dispatchEvent(event); });
      // A browser releases a pointer's capture implicitly once its pointerup or pointercancel is dispatched.
      if (type === "pointerup" || type === "pointercancel") activeCaptures.delete(options.pointerId ?? 7);
      stubGeometry();
      return event;
    },
    async key(init, target = canvas()) {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      await act(async () => { target.dispatchEvent(event); });
      stubGeometry();
      return event;
    },
    async openNativeEnvelope(contents, path, displayName) {
      const expected = workflow.openNativeDocument(contents).document;
      if (!expected) throw new Error(`The envelope for ${displayName} does not open`);
      const expectedIds = objectIdsIn(expected);
      const expectedRecords = storedMarkView(expected);
      const params = new URLSearchParams();
      params.set("openDocumentText", contents);
      params.set("path", path);
      params.set("displayName", displayName);
      window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
      await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
      await waitUntil(() => {
        const current = snapshot();
        return current.file.path === path && activeTabTitle() === displayName
          && isDeepStrictEqual(objectIdsIn(current.document), expectedIds)
          && isDeepStrictEqual(storedMarkView(current.document), expectedRecords);
      }, `the open of ${displayName}`);
      stubGeometry();
      return snapshot();
    },
    async save() {
      const path = snapshot().file.path;
      if (!path) throw new Error("Save needs an opened path");
      const first = nativeIo.writes.length;
      nativeIo.desktop = true;
      try {
        await command("document.save");
        await waitUntil(() => nativeIo.writes.slice(first).some(write => write.path === path) && !snapshot().file.dirty, "the save");
      } finally {
        nativeIo.desktop = false;
      }
      const written = nativeIo.writes.slice(first).filter(write => write.path === path);
      if (written.length !== 1) throw new Error(`Expected one write to ${path}, got ${written.length}`);
      return written[0]!.contents;
    }
  };
  try {
    await act(async () => reactRoot.render(createElement(MainWindow, {
      initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden", initialRulersVisible: false,
      initialCrosshairsVisible: false, nativePalette: false, shortcutPlatform: platform
    })));
    await waitUntil(() => window.__CHEMDRAFT_AGENT__ !== undefined, "the agent bridge");
    stubGeometry();
    return await body(mounted);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
    delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", "/");
    nativeIo.desktop = false;
    vi.unstubAllGlobals();
    captureMethods.forEach((method, index) => {
      const descriptor = captureDescriptors[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
  }
}

/** A fresh file path per case, built by the injected platform's own path rules. */
function casePath(platform: Platform, base: string): { path: string; displayName: string } {
  const displayName = `${base}-${platform}.chemdraft`;
  const rules = platform === "windows" ? win32Path : posixPath;
  const root = platform === "windows" ? `C:${win32Path.sep}` : posixPath.sep;
  return { path: rules.join(root, "Users", "tester", "m01b", displayName), displayName };
}

/**
 * The text tool at (60, 60) on empty page: type "note" and finish the edit with Escape. Waits for the
 * editor, then for the committed text and the editor's teardown; no fixed sleeps.
 */
async function commitTextNote(app: MountedWindow): Promise<boolean> {
  const editorElement = () => app.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
  const existing = new Set(textsIn(app.document()).map(text => text.id));
  await app.command("tool.text");
  await app.pointer("pointerdown", { x: 60, y: 60 });
  await app.pointer("pointerup", { x: 60, y: 60 });
  await waitUntil(() => editorElement() !== null, "the text editor");
  const editor = editorElement();
  if (!editor) throw new Error("The text tool opened no editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "note");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await app.key({ key: "Escape", code: "Escape" }, editor);
  await waitUntil(() => editorElement() === null
    && textsIn(app.document()).some(text => !existing.has(text.id) && text.text === "note"), "the committed text and the editor's teardown");
  return true;
}

/** The actual Undo, and what it changed: the drawing, the redo state and the status line. */
async function observeUndo(app: MountedWindow) {
  const before = app.document();
  const historyBefore = app.history();
  await app.command("edit.undo");
  const after = app.document();
  return {
    historyBefore, historyAfter: app.history(), status: app.status(),
    objectsUnchanged: JSON.stringify(after.pages[0]!.objects) === JSON.stringify(before.pages[0]!.objects),
    after
  };
}

/** Loads the real RDKit engine for the enclosing suite and resets the process-wide loader after it. */
function useRealRdkit() {
  beforeAll(async () => {
    installDomRdkitLoader();
    rdkitModule = await ensureRdkit();
  }, SETUP_TIMEOUT);
  afterAll(() => {
    rdkitModule = undefined;
    resetRdkitForTesting();
  });
}

describe("M-01b harness: empty mount, open after mount, desktop Save and reopen", () => {
  useRealRdkit();

  describe.each(reportPlatforms)("harness (%s)", platform => {
    for (const angle of reportAngles) {
      describe(`electronMarkDrawing(${angle}) through open, Save and reopen`, () => {
        const record: { source?: ChemDraftDocument; installed?: AgentSnapshot; reopened?: AgentSnapshot; saved?: string;
          emptyMount?: AgentSnapshot; firstPath?: string } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            record.emptyMount = app.snapshot();
            const source = electronMarkDrawing(angle);
            record.source = source;
            const first = casePath(platform, `harness-drawing-${angle}`);
            record.firstPath = first.path;
            record.installed = await app.openNativeEnvelope(workflow.createNativeSavePayload(source).contents, first.path, first.displayName);
            record.saved = await app.save();
            const second = casePath(platform, `harness-drawing-${angle}-saved`);
            record.reopened = await app.openNativeEnvelope(record.saved, second.path, second.displayName);
          });
        }, SETUP_TIMEOUT);

        it("mounts empty, opens after mount, saves to the opened path and reopens the bytes at a fresh path", () => {
          expect(record.emptyMount!.document.pages[0]!.objects).toStrictEqual([]);
          expect(record.emptyMount!.file).toStrictEqual({ dirty: false, path: undefined });
          expect(record.installed!.file).toStrictEqual({ dirty: false, path: record.firstPath });
          expect(record.reopened!.file).toStrictEqual({ dirty: false, path: casePath(platform, `harness-drawing-${angle}-saved`).path });
          expect(record.saved!.length).toBeGreaterThan(0);
        });

        it("keeps the shared drawing's literal native data through open, Save and reopen", () => {
          expect(storedMarkView(record.installed!.document)).toStrictEqual(storedMarkView(record.source!));
          expect(storedMarkView(record.reopened!.document)).toStrictEqual(storedMarkView(record.installed!.document));
          const identity = graphIdentity(moleculeById(record.reopened!.document, "A"));
          expect(identity).toStrictEqual(smilesIdentity("C[O-]"));
          expect(graphIdentity(moleculeById(record.reopened!.document, "B"))).toStrictEqual(smilesIdentity("CC"));
        });
      });
    }
  });
});

// ---- Step 2: cancel-normalizes-legacy-charge-marks (stage 5) ----

const LEGACY_SIGN_CENTER: Point = { x: 272, y: 208 };

/**
 * Boc-glycine with its + moved off N and normalized loose, then scripted as an older file stored it:
 * the molecule's frame turned, the same + at (272, 208) as a bare point with no atom association,
 * every atom contribution zero, and a distant ethane B. Saved as it is, without normalizing.
 */
function legacyCarbonylFile(angle: ElectronMarkAngle) {
  const fixture = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const plus = dropMark(fixture.document);
  const detached = workflow.normalizeCommittedDocument(workflow.moveDocumentObject(fixture.document, plus.id, { x: 560, y: 110 }));
  const molecule = dropMolecule(detached);
  const pageId = detached.pages[0]!.id;
  const sign = markById(detached, plus.id);
  const changes: Partial<ElectronMarkObject> = {
    x: LEGACY_SIGN_CENTER.x - sign.width / 2, y: LEGACY_SIGN_CENTER.y - sign.height / 2,
    anchor: { kind: "point", point: LEGACY_SIGN_CENTER }, atomAssociation: undefined
  };
  const scripted = applyPatches(detached, [
    { op: "updateObject", objectId: molecule.id, changes: { rotation: angle } },
    { op: "updateObject", objectId: plus.id, changes },
    { op: "addObject", pageId, object: ethane("B", { x: 600, y: 500 }, { x: 622, y: 500 }) },
    { op: "setSelection", pageId, objectIds: [] }
  ], { now: phase4Timestamp });
  return {
    detached, scripted, moleculeId: molecule.id, markId: plus.id,
    nitrogenId: fixture.nitrogen.id, oxygenId: fixture.carbonylOxygen.id,
    contents: workflow.createNativeSavePayload(scripted).contents
  };
}

type LegacyFile = ReturnType<typeof legacyCarbonylFile>;
type CancelVariant = "Escape" | "pointercancel";

interface InstalledLegacy {
  snapshot: AgentSnapshot;
  title: string | undefined;
  oxygen: AtomChemistry;
  nitrogen: AtomChemistry;
  markCenter: Point;
  rawOxygenDistance: number;
  markRecord: Record<string, unknown>;
  history: { canUndo: string | null; canRedo: string | null };
}

function installedLegacy(app: MountedWindow, file: LegacyFile): InstalledLegacy {
  const snapshot = app.snapshot();
  const molecule = moleculeById(snapshot.document, file.moleculeId);
  const mark = markById(snapshot.document, file.markId);
  return {
    snapshot, title: app.activeTabTitle(),
    oxygen: atomChemistry(molecule, file.oxygenId), nitrogen: atomChemistry(molecule, file.nitrogenId),
    markCenter: markCenterOf(mark), rawOxygenDistance: pointDistance(markCenterOf(mark), atomById(molecule, file.oxygenId)),
    markRecord: storedMarkRecord(snapshot.document, file.markId), history: app.history()
  };
}

/** The legacy drawing's chemistry and mark as one record, for the stage 5 expected failures. */
function legacyChemistryView(document: ChemDraftDocument, file: LegacyFile) {
  const molecule = moleculeById(document, file.moleculeId);
  return {
    oxygen: atomChemistry(molecule, file.oxygenId),
    nitrogen: atomChemistry(molecule, file.nitrogenId),
    mark: storedMarkRecord(document, file.markId)
  };
}

const neutralAtom: AtomChemistry = { formalCharge: 0, markCharge: 0, hydrogens: 0 };

/** A molecule's graph without its charges: frame, atom ids, elements and raw places, bond ids and orders. */
interface GraphData {
  id: string;
  rotation: number;
  atoms: Array<{ id: string; element: string; x: number; y: number }>;
  bonds: Array<{ id: string; fromAtomId: string; toAtomId: string; order: string }>;
}
function graphData(molecule: MoleculeObject): GraphData {
  return {
    id: molecule.id, rotation: molecule.rotation,
    atoms: molecule.atoms.map(atom => ({ id: atom.id, element: atom.element, x: atom.x, y: atom.y })),
    bonds: molecule.bonds.map(bond => ({ id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order }))
  };
}
/** Boc-glycine and ethane B of one legacy-file state: graph data and identities regenerated by the real engine. */
interface LegacyGraphs {
  glycine: { graph: GraphData; identity: GraphIdentity };
  ethane: { graph: GraphData; identity: GraphIdentity };
}
function legacyGraphs(document: ChemDraftDocument, file: LegacyFile): LegacyGraphs {
  const glycine = moleculeById(document, file.moleculeId), witness = moleculeById(document, "B");
  return {
    glycine: { graph: graphData(glycine), identity: graphIdentity(glycine) },
    ethane: { graph: graphData(witness), identity: graphIdentity(witness) }
  };
}
type LegacyChemistry = ReturnType<typeof legacyChemistryView>;
/** The stage 5 relationship for one legacy state: neutral O, unchanged N and mark, Boc-glycine's stored identity. */
interface LegacyFlip { chemistry: LegacyChemistry; glycineIdentity: GraphIdentity }

/**
 * The opened tab's start snapshot. An open-time mismatch report or an explicitly free mark may follow
 * stage 5, so the mark's own record is the cancellation baseline (not compared with the file here);
 * the stored file is the chemistry baseline.
 */
function expectInstalledLegacy(installed: InstalledLegacy, file: LegacyFile, path: string, displayName: string) {
  expect(installed.snapshot.file.path).toBe(path);
  expect(installed.title).toBe(displayName);
  expect(installed.snapshot.document.selection.objectIds).toStrictEqual([]);
  expect(installed.oxygen).toStrictEqual(neutralAtom);
  expect(installed.nitrogen).toStrictEqual({ formalCharge: 0, markCharge: 0, hydrogens: 1 });
  expect(installed.markCenter).toStrictEqual(LEGACY_SIGN_CENTER);
  expect(installed.rawOxygenDistance).toBeCloseTo(20, 9);
  expect(storedMoleculeRecord(installed.snapshot.document, file.moleculeId))
    .toStrictEqual(storedMoleculeRecord(file.scripted, file.moleculeId));
  expect(installed.history).toStrictEqual({ canUndo: "false", canRedo: "false" });
}

describe("cancel-normalizes-legacy-charge-marks: the scripted legacy file", () => {
  useRealRdkit();
  for (const angle of reportAngles) {
    it(`detaching the + leaves N and the carbonyl O neutral, and the stored file keeps them so at ${angle}°`, () => {
      const file = legacyCarbonylFile(angle);
      const detached = dropMolecule(file.detached);
      for (const atomId of [file.nitrogenId, file.oxygenId]) {
        const atom = atomById(detached, atomId);
        expect([atom.formalCharge, atom.markCharge ?? 0]).toStrictEqual([0, 0]);
      }
      expect(atomById(detached, file.oxygenId)).toMatchObject({ element: "O", x: 272, y: 228 });
      expect(detached.atoms.indexOf(atomById(detached, file.oxygenId))).toBe(10);
      const stored = moleculeById(file.scripted, file.moleculeId);
      expect(stored.rotation).toBe(angle);
      expect(stored.atoms.map(atom => [atom.id, atom.x, atom.y])).toStrictEqual(detached.atoms.map(atom => [atom.id, atom.x, atom.y]));
      expect(stored.atoms.every(atom => atom.formalCharge === 0 && atom.markCharge === undefined && atom.markRadicals === undefined)).toBe(true);
      const sign = markById(file.scripted, file.markId);
      expect(sign.anchor).toStrictEqual({ kind: "point", point: LEGACY_SIGN_CENTER });
      const serialized = serializedNativeObject(file.contents, file.markId, "electron-mark");
      expect(serialized.anchor).toStrictEqual({ kind: "point", point: LEGACY_SIGN_CENTER });
      expect(Object.hasOwn(serialized, "atomAssociation")).toBe(false);
      expect(pointDistance(markCenterOf(sign), atomById(stored, file.oxygenId))).toBeCloseTo(20, 9);
    });
  }
});

describe.each(reportPlatforms)("cancel-normalizes-legacy-charge-marks: mounted cancellation (%s)", platform => {
  useRealRdkit();
  for (const variant of ["Escape", "pointercancel"] as const satisfies readonly CancelVariant[]) {
    for (const angle of reportAngles) {
      describe(`${variant} at ${angle}°`, () => {
        const file = legacyCarbonylFile(angle);
        const opened = casePath(platform, `legacy-${variant}-${angle}`);
        const reopenedPath = casePath(platform, `legacy-${variant}-${angle}-saved`);
        const record: {
          installed?: InstalledLegacy; toolBeforePress?: string; pressed?: ChemDraftDocument; preview?: ChemDraftDocument; provisionalId?: string;
          capturedClass?: string;
          capturedBeforeCancel?: boolean; capturedAfterCancel?: boolean;
          cancelEvent?: { defaultPrevented: boolean }; cancelStatus?: string; afterCancel?: ChemDraftDocument;
          historyAfterCancel?: { canUndo: string | null; canRedo: string | null };
          // Escape only: the pointer's release after the cancellation, before Undo and saving.
          afterRelease?: ChemDraftDocument; historyAfterRelease?: { canUndo: string | null; canRedo: string | null };
          undo?: Awaited<ReturnType<typeof observeUndo>>; saved?: string; reopened?: AgentSnapshot;
        } = {};
        // Read back outside the expected failures: a missing atom or an unreadable molfile throws here.
        const views: {
          graphs?: { stored: LegacyGraphs; installed: LegacyGraphs; live: LegacyGraphs; reopened: LegacyGraphs };
          pressOxygen?: AtomChemistry; previewOxygen?: AtomChemistry; flipActual?: { live: LegacyFlip; reopened: LegacyFlip };
          flipExpected?: { live: LegacyFlip; reopened: LegacyFlip }; ethaneIdentity?: GraphIdentity;
        } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            await app.openNativeEnvelope(file.contents, opened.path, opened.displayName);
            // Read the installed snapshot before any tool is selected.
            record.installed = installedLegacy(app, file);
            await app.command("tool.bond");
            record.toolBeforePress = app.snapshot().activeToolCommandId;
            await app.pointer("pointermove", { x: 60, y: 80 });
            await app.pointer("pointerdown", { x: 60, y: 80 });
            // Sampled at once: the press itself replaces the drawing with the placement preview.
            record.pressed = app.document();
            await app.pointer("pointermove", { x: 104, y: 80 }, { buttons: 1 });
            record.preview = app.document();
            const installedIds = new Set(objectIdsIn(record.installed.snapshot.document));
            record.provisionalId = moleculesIn(record.preview).find(molecule => !installedIds.has(molecule.id))?.id;
            const captured = app.capturedTarget(7);
            record.capturedClass = captured?.className;
            if (variant === "Escape") {
              record.capturedBeforeCancel = captured?.hasPointerCapture(7) ?? false;
              const event = await app.key({ key: "Escape", code: "Escape" });
              record.cancelEvent = { defaultPrevented: event.defaultPrevented };
              // Sampled at once, before any pointerup: only the app's own release can clear the capture here.
              record.capturedAfterCancel = app.capturedTarget(7) !== undefined;
            } else {
              if (!captured) throw new Error("The held placement captured no element for pointer 7");
              record.capturedBeforeCancel = captured.hasPointerCapture(7);
              const event = await app.pointer("pointercancel", { x: 104, y: 80 }, { pointerId: 7, target: captured });
              record.cancelEvent = { defaultPrevented: event.defaultPrevented };
              record.capturedAfterCancel = captured.hasPointerCapture(7);
            }
            record.cancelStatus = app.status();
            record.afterCancel = app.document();
            record.historyAfterCancel = app.history();
            if (variant === "Escape") {
              // The mouse button comes up after Escape, for the same pointer: it must not place the canceled bond.
              await app.pointer("pointerup", { x: 104, y: 80 }, { pointerId: 7, target: captured });
              record.afterRelease = app.document();
              record.historyAfterRelease = app.history();
            }
            record.undo = await observeUndo(app);
            record.saved = await app.save();
            record.reopened = await app.openNativeEnvelope(record.saved, reopenedPath.path, reopenedPath.displayName);
          });
        }, SETUP_TIMEOUT);
        beforeAll(() => {
          const installed = record.installed!, afterCancel = record.afterCancel!, reopened = record.reopened!.document;
          const stored = legacyGraphs(file.scripted, file);
          views.graphs = {
            stored, installed: legacyGraphs(installed.snapshot.document, file), live: legacyGraphs(afterCancel, file),
            reopened: legacyGraphs(reopened, file)
          };
          views.ethaneIdentity = smilesIdentity("CC");
          views.pressOxygen = atomChemistry(moleculeById(record.pressed!, file.moleculeId), file.oxygenId);
          views.previewOxygen = atomChemistry(moleculeById(record.preview!, file.moleculeId), file.oxygenId);
          const intended: LegacyFlip = {
            chemistry: { oxygen: neutralAtom, nitrogen: installed.nitrogen, mark: installed.markRecord },
            glycineIdentity: stored.glycine.identity
          };
          views.flipActual = {
            live: { chemistry: legacyChemistryView(afterCancel, file), glycineIdentity: views.graphs.live.glycine.identity },
            reopened: { chemistry: legacyChemistryView(reopened, file), glycineIdentity: views.graphs.reopened.glycine.identity }
          };
          views.flipExpected = { live: intended, reopened: intended };
        });

        it("opens the legacy file after mount with neutral stored chemistry", () => {
          expectInstalledLegacy(record.installed!, file, opened.path, opened.displayName);
        });

        it("the held press shows a real native preview molecule with a bond", () => {
          expect(record.toolBeforePress).toBe("tool.bond");
          expect(record.provisionalId).toBeDefined();
          const provisional = moleculeById(record.preview!, record.provisionalId!);
          expect(provisional.bonds.length).toBeGreaterThanOrEqual(1);
          expect(objectIdsIn(record.preview!)).toStrictEqual([...objectIdsIn(record.installed!.snapshot.document), record.provisionalId]);
        });

        it(`cancel-normalizes-legacy-charge-marks | ${variant} preview | ${angle}° | known limit (1.3)`, () => {
          expect({ press: views.pressOxygen, held: views.previewOxygen }).toStrictEqual({
            press: { formalCharge: 1, markCharge: 1, hydrogens: 1 }, held: { formalCharge: 1, markCharge: 1, hydrogens: 1 }
          });
        });

        it(`${variant} removes the preview, keeps the graphs and the sign's place, and leaves no Undo step`, () => {
          const after = record.afterCancel!;
          if (variant === "Escape") {
            expect(record.cancelEvent).toStrictEqual({ defaultPrevented: true });
            expect(record.cancelStatus).toBe("Single bond molecule canceled");
          }
          expect(objectIdsIn(after)).toStrictEqual(objectIdsIn(record.installed!.snapshot.document));
          expect(after.pages[0]!.objects.some(object => object.id === record.provisionalId)).toBe(false);
          const graphCounts = (document: ChemDraftDocument) => moleculesIn(document).map(molecule => [molecule.id, molecule.atoms.length, molecule.bonds.length]);
          expect(graphCounts(after)).toStrictEqual(graphCounts(record.installed!.snapshot.document));
          expect(markCenterOf(markById(after, file.markId))).toStrictEqual(LEGACY_SIGN_CENTER);
          expect(legacyChemistryView(after, file).nitrogen).toStrictEqual(record.installed!.nitrogen);
          expect(record.historyAfterCancel).toStrictEqual({ canUndo: "false", canRedo: "false" });
          expect(record.undo!.status).toBe("Nothing to undo");
          expect(record.undo!.objectsUnchanged).toBe(true);
          expect(record.undo!.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "false" });
        });

        if (variant === "Escape") {
          it("Escape itself releases the held placement's pointer capture", () => {
            // Sampled before any pointerup, so the test double's implicit release cannot stand in for the app's.
            expect([record.capturedBeforeCancel, record.capturedAfterCancel]).toStrictEqual([true, false]);
          });

          it("releasing the mouse after Escape places no bond and leaves no Undo step", () => {
            const installedIds = objectIdsIn(record.installed!.snapshot.document);
            expect(objectIdsIn(record.afterCancel!)).toStrictEqual(installedIds);
            expect(objectIdsIn(record.afterRelease!)).toStrictEqual(installedIds);
            const bondCount = (document: ChemDraftDocument) => moleculesIn(document).reduce((sum, molecule) => sum + molecule.bonds.length, 0);
            expect(bondCount(record.afterRelease!)).toBe(bondCount(record.installed!.snapshot.document));
            expect(record.afterRelease!.pages[0]!.objects.some(object => object.id === record.provisionalId)).toBe(false);
            expect(record.historyAfterRelease).toStrictEqual({ canUndo: "false", canRedo: "false" });
          });
        } else {
          it("pointercancel's implicit cleanup leaves the held placement's pointer uncaptured", () => {
            // The browser (and the test double) clears capture after pointercancel, so this checks implicit
            // cleanup, not an application release.
            expect([record.capturedBeforeCancel, record.capturedAfterCancel]).toStrictEqual([true, false]);
          });
        }

        it("the stored, installed, live and reopened graphs agree, and ethane's identity is unchanged on both sides", () => {
          const { stored, installed, live, reopened } = views.graphs!;
          for (const state of [installed, live, reopened]) {
            expect([state.glycine.graph, state.ethane.graph]).toStrictEqual([stored.glycine.graph, stored.ethane.graph]);
            expect(state.ethane.identity).toStrictEqual(stored.ethane.identity);
          }
          expect(stored.ethane.identity).toStrictEqual(views.ethaneIdentity);
          expect(installed.glycine.identity).toStrictEqual(stored.glycine.identity);
        });

        it("the saved file after the cancellation reopens with the same graphs and sign", () => {
          const reopened = record.reopened!.document;
          expect(record.reopened!.file).toStrictEqual({ dirty: false, path: reopenedPath.path });
          expect(objectIdsIn(reopened)).toStrictEqual(objectIdsIn(record.afterCancel!));
          expect(graphIdentity(moleculeById(reopened, "B"))).toStrictEqual(smilesIdentity("CC"));
          expect(markCenterOf(markById(reopened, file.markId))).toStrictEqual(LEGACY_SIGN_CENTER);
        });

        it(`cancel-normalizes-legacy-charge-marks | ${variant} | flip stage 5 | ${angle}°`, () => {
          expect(views.flipActual).toStrictEqual(views.flipExpected);
        });
      });
    }
  }

  for (const angle of reportAngles) {
    describe(`unrelated text commit at ${angle}°`, () => {
      const file = legacyCarbonylFile(angle);
      const opened = casePath(platform, `legacy-text-${angle}`);
      const record: {
        installed?: InstalledLegacy; editorOpened?: boolean; afterText?: ChemDraftDocument;
        historyAfterText?: { canUndo: string | null; canRedo: string | null };
        undo?: Awaited<ReturnType<typeof observeUndo>>;
      } = {};
      // Read back outside the expected failure, chemistry before Undo included.
      const views: {
        graphs?: { stored: LegacyGraphs; installed: LegacyGraphs; beforeUndo: LegacyGraphs; afterUndo: LegacyGraphs };
        ethaneIdentity?: GraphIdentity; flipActual?: LegacyFlip; flipExpected?: LegacyFlip;
      } = {};
      beforeAll(async () => {
        await withMountedWindow(platform, async app => {
          await app.openNativeEnvelope(file.contents, opened.path, opened.displayName);
          record.installed = installedLegacy(app, file);
          record.editorOpened = await commitTextNote(app);
          record.afterText = app.document();
          record.historyAfterText = app.history();
          record.undo = await observeUndo(app);
        });
      }, SETUP_TIMEOUT);
      beforeAll(() => {
        const installed = record.installed!, afterText = record.afterText!;
        const stored = legacyGraphs(file.scripted, file);
        views.graphs = {
          stored, installed: legacyGraphs(installed.snapshot.document, file), beforeUndo: legacyGraphs(afterText, file),
          afterUndo: legacyGraphs(record.undo!.after, file)
        };
        views.ethaneIdentity = smilesIdentity("CC");
        views.flipActual = { chemistry: legacyChemistryView(afterText, file), glycineIdentity: views.graphs.beforeUndo.glycine.identity };
        views.flipExpected = {
          chemistry: { oxygen: neutralAtom, nitrogen: installed.nitrogen, mark: installed.markRecord },
          glycineIdentity: stored.glycine.identity
        };
      });

      it("opens the legacy file after mount with neutral stored chemistry", () => {
        expectInstalledLegacy(record.installed!, file, opened.path, opened.displayName);
      });

      it("adds exactly one editable nonempty text as one reversible change; Undo removes it", () => {
        const added = textsIn(record.afterText!).filter(text => !objectIdsIn(record.installed!.snapshot.document).includes(text.id));
        expect(record.editorOpened).toBe(true);
        expect(added.map(text => text.text)).toStrictEqual(["note"]);
        expect(objectIdsIn(record.afterText!)).toStrictEqual([...objectIdsIn(record.installed!.snapshot.document), added[0]!.id]);
        expect(record.historyAfterText).toStrictEqual({ canUndo: "true", canRedo: "false" });
        expect(record.undo!.objectsUnchanged).toBe(false);
        expect(textsIn(record.undo!.after)).toStrictEqual([]);
        expect(objectIdsIn(record.undo!.after)).toStrictEqual(objectIdsIn(record.installed!.snapshot.document));
        expect(record.undo!.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "true" });
      });

      it("the stored, installed and edited graphs agree, and ethane's identity is unchanged before the text and after its Undo", () => {
        const { stored, installed, beforeUndo, afterUndo } = views.graphs!;
        for (const state of [installed, beforeUndo, afterUndo]) {
          expect([state.glycine.graph, state.ethane.graph]).toStrictEqual([stored.glycine.graph, stored.ethane.graph]);
          expect(state.ethane.identity).toStrictEqual(stored.ethane.identity);
        }
        expect(stored.ethane.identity).toStrictEqual(views.ethaneIdentity);
        expect(installed.glycine.identity).toStrictEqual(stored.glycine.identity);
        expect(afterUndo.glycine.identity).toStrictEqual(installed.glycine.identity);
      });

      it(`cancel-normalizes-legacy-charge-marks | text commit | ${angle}° | known limit (1.3)`, () => {
        expect(legacyChemistryView(record.afterText!, file).oxygen).toStrictEqual({ formalCharge: 1, markCharge: 1, hydrogens: 1 });
      });

      it.fails(`cancel-normalizes-legacy-charge-marks | text commit flip | ${angle}° | known limit (1.3)`, () => {
        expect(views.flipActual).toStrictEqual(views.flipExpected);
      });
    });
  }
});

// ---- Step 1 (shared) and step 3: delete-leaves-charge-mark (stage 3) and the Cut control ----

type ClipboardDouble = {
  types: string[];
  files: File[];
  setData(type: string, value: string): void;
  getData(type: string): string;
  clearData(): void;
};
/** A writable DataTransfer stand-in for a `cut`/`paste` event in the browser runtime. */
function clipboardDouble(initial: ReadonlyArray<[string, string]> = []): ClipboardDouble {
  const data = new Map<string, string>(initial);
  const double: ClipboardDouble = {
    types: [...data.keys()],
    files: [],
    setData(type, value) { data.set(type, value); double.types = [...data.keys()]; },
    getData: type => data.get(type) ?? "",
    clearData() { data.clear(); double.types = []; }
  };
  return double;
}

const NA: Point = { x: 200, y: 200 };

/**
 * Na at (200, 200) with its frame turned by `angle`, the + the native atom tool places for it (made an
 * explicit link, so the witness cannot take it), and an ethane witness: b0 12 px beyond the sign's
 * actual center and b1 22 px further, along the outward direction from Na, raw atoms turned with the
 * view and a zero stored frame. Na alone is reselected after placement.
 */
function sodiumDrawing(angle: ElectronMarkAngle, witness: "beside" | "far" = "beside") {
  const base = workflow.createPhase4Document("Sodium beside ethane");
  const pageId = base.pages[0]!.id;
  const sodium = plainMolecule("Na", [{ id: "na", element: "Na", x: NA.x, y: NA.y, formalCharge: 0 }], [], angle);
  const selected = applyPatches(base, [
    { op: "addObject", pageId, object: sodium }, { op: "setSelection", pageId, objectIds: ["Na"] }
  ], { now: phase4Timestamp });
  const placed = workflow.normalizeCommittedDocument(workflow.applyChargeToolAtNativeAtom(selected, 1,
    { kind: "atom", objectId: "Na", atomId: "na", distanceToPointer: 0 }));
  const toolSelection = [...placed.selection.objectIds];
  const sign = marksIn(placed)[0]!;
  const center = markCenterOf(sign);
  const length = pointDistance(center, NA);
  const unit = { x: (center.x - NA.x) / length, y: (center.y - NA.y) / length };
  const b0 = witness === "beside" ? { x: center.x + 12 * unit.x, y: center.y + 12 * unit.y } : { x: 600, y: 500 };
  const b1 = witness === "beside" ? { x: b0.x + 22 * unit.x, y: b0.y + 22 * unit.y } : { x: 622, y: 500 };
  const linked: Partial<ElectronMarkObject> = { atomAssociation: "explicit" };
  const document = workflow.normalizeCommittedDocument(applyPatches(placed, [
    { op: "updateObject", objectId: sign.id, changes: linked },
    { op: "addObject", pageId, object: ethane("B", b0, b1) },
    { op: "setSelection", pageId, objectIds: ["Na"] }
  ], { now: phase4Timestamp }));
  return { document, markId: sign.id, center, toolSelection, b0, b1, contents: workflow.createNativeSavePayload(document).contents };
}
type SodiumDrawing = ReturnType<typeof sodiumDrawing>;

describe("delete-leaves-charge-mark: the sodium and ethane drawing", () => {
  useRealRdkit();
  for (const angle of reportAngles) {
    it(`the atom tool's + belongs to Na, the witness is neutral ethane, and Na alone is selected at ${angle}°`, () => {
      const drawing = sodiumDrawing(angle);
      expect(drawing.toolSelection).toStrictEqual([drawing.markId]);
      expect(drawing.document.selection.objectIds).toStrictEqual(["Na"]);
      expect(pointDistance(drawing.center, turnAbout(sodiumDrawing(0).center, NA, angle))).toBeLessThan(1e-9);
      expect(pointDistance(drawing.b0, drawing.center)).toBeCloseTo(12, 9);
      expect(pointDistance(drawing.b1, drawing.b0)).toBeCloseTo(22, 9);
      expect(pointDistance(drawing.b1, NA) - pointDistance(drawing.b0, NA)).toBeCloseTo(22, 9);
      const owners = workflow.committedElectronMarkAssignments(drawing.document.pages[0]!).anchorByMarkId;
      expect(owners).toStrictEqual(new Map([[drawing.markId, { objectId: "Na", atomId: "na" }]]));
      expect(markById(drawing.document, drawing.markId).atomAssociation).toBe("explicit");
      expect(atomById(moleculeById(drawing.document, "Na"), "na")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      const witness = moleculeById(drawing.document, "B");
      expect(witness.rotation).toBe(0);
      expect(witness.atoms.map(atom => atom.formalCharge)).toStrictEqual([0, 0]);
      expect(graphIdentity(witness)).toStrictEqual({ ...smilesIdentity("CC"), formula: "C2H6", atoms: 2, bonds: 1 });
    });
  }
});

/** What the mounted window shows for the sodium drawing just before an action on Na alone. */
function preActionView(snapshot: AgentSnapshot, drawing: SodiumDrawing) {
  return {
    selection: snapshot.document.selection.objectIds,
    ids: objectIdsIn(snapshot.document),
    sodium: storedMoleculeRecord(snapshot.document, "Na"),
    mark: storedMarkRecord(snapshot.document, drawing.markId),
    witness: storedMoleculeRecord(snapshot.document, "B")
  };
}

describe.each(reportPlatforms)("delete-leaves-charge-mark: mounted Delete and Cut of Na alone (%s)", platform => {
  useRealRdkit();
  const undoChord: KeyboardEventInit = { key: "z", code: "KeyZ", metaKey: platform === "macos", ctrlKey: platform === "windows" };

  for (const angle of reportAngles) {
    describe(`Delete at ${angle}°`, () => {
      const drawing = sodiumDrawing(angle);
      const opened = casePath(platform, `sodium-delete-${angle}`);
      const record: { before?: ReturnType<typeof preActionView>; deleteEvent?: boolean; after?: ChemDraftDocument;
        history?: { canUndo: string | null; canRedo: string | null }; status?: string } = {};
      // Read back outside the test: a missing witness or an unreadable molfile throws here.
      type DeleteFlip = { markPresent: boolean; witness: Record<string, unknown>; identity: GraphIdentity };
      const flip: { actual?: DeleteFlip; expected?: DeleteFlip } = {};
      beforeAll(async () => {
        await withMountedWindow(platform, async app => {
          const installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
          record.before = preActionView(installed, drawing);
          const event = await app.key({ key: "Delete", code: "Delete" });
          record.deleteEvent = event.defaultPrevented;
          record.after = app.document();
          record.history = app.history();
          record.status = app.status();
        });
      }, SETUP_TIMEOUT);
      beforeAll(() => {
        const after = record.after!;
        flip.actual = {
          markPresent: marksIn(after).some(mark => mark.id === drawing.markId),
          witness: storedMoleculeRecord(after, "B"), identity: graphIdentity(moleculeById(after, "B"))
        };
        flip.expected = { markPresent: false, witness: record.before!.witness, identity: smilesIdentity("CC") };
      });

      it("starts from the opened file with Na alone selected", () => {
        expect(record.before!.selection).toStrictEqual(["Na"]);
        expect(record.before!.ids).toStrictEqual(["Na", drawing.markId, "B"]);
        expect(record.before!.mark).toStrictEqual(storedMarkRecord(drawing.document, drawing.markId));
        expect(record.before!.witness).toStrictEqual(storedMoleculeRecord(drawing.document, "B"));
      });

      it("Delete removes Na as one Undo step", () => {
        expect(record.deleteEvent).toBe(true);
        expect(record.after!.pages[0]!.objects.some(object => object.id === "Na")).toBe(false);
        expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
      });

      it(`delete-leaves-charge-mark | mounted Delete | ${angle}° | removes Na's mark, the ethane keeps its chemistry`, () => {
        expect(flip.actual).toStrictEqual(flip.expected);
      });
    });

    describe(`Cut at ${angle}° (driveCut)`, () => {
      const drawing = sodiumDrawing(angle);
      const record: Partial<Awaited<ReturnType<typeof driveCut>>> = {};
      beforeAll(async () => {
        Object.assign(record, await driveCut(platform, drawing, `sodium-cut-${angle}`, undoChord));
      }, SETUP_TIMEOUT);

      it("the injected platform's chord is Cut and the opposite modifier is not", () => {
        expect(record.shortcut).toStrictEqual({
          macosNormal: "clipboard.cut", windowsNormal: "clipboard.cut", macosOpposite: undefined, windowsOpposite: undefined,
          registryNormal: "clipboard.cut", registryOpposite: undefined, defaultNormal: "clipboard.cut", defaultOpposite: undefined,
          registryDispatched: "clipboard.cut"
        });
      });

      it("the normal Cut keydown in the mounted window is left uncanceled for the system clipboard and changes nothing", () => {
        expect(record.keydown!.before.selection).toStrictEqual(["Na"]);
        expect(record.keydown!.defaultPrevented).toBe(false);
        // The mounted handler resolved the dispatched chord to Cut and handed it to the system clipboard.
        expect(record.keydown!.mountedClipboardRoute).toStrictEqual(["clipboard.cut"]);
        expect(record.keydown!.objectsUnchanged).toBe(true);
        expect(record.keydown!.history).toStrictEqual({ canUndo: "false", canRedo: "false" });
      });

      it("one cut event writes the copy payload with Na and its mark under their original ids", () => {
        expect(record.cut!.before.selection).toStrictEqual(["Na"]);
        expect(record.cut!.defaultPrevented).toBe(true);
        expect(record.cut!.decoded).toStrictEqual(record.cut!.copyPayload);
        const decoded = record.cut!.decoded!;
        expect(decoded.objects.map(object => object.id)).toStrictEqual(["Na", drawing.markId]);
        const carried = decoded.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark");
        expect(carried && { anchor: carried.anchor, atomAssociation: carried.atomAssociation })
          .toStrictEqual({ anchor: { kind: "atom", objectId: "Na", atomId: "na" }, atomAssociation: "explicit" });
      });

      it("Cut removes Na and its mark and leaves the ethane untouched", () => {
        const after = record.cut!.after;
        expect(objectIdsIn(after)).toStrictEqual(["B"]);
        expect(storedMoleculeRecord(after, "B")).toStrictEqual(record.cut!.before.witness);
        expect(graphIdentity(moleculeById(after, "B"))).toStrictEqual(smilesIdentity("CC"));
        expect(record.cut!.historyAfterCut).toStrictEqual({ canUndo: "true", canRedo: "false" });
      });

      it("the platform Undo chord restores the exact pre-Cut ids and chemistry", () => {
        const restored = record.cut!.restored;
        expect(record.cut!.undoPrevented).toBe(true);
        expect(preActionView(restored, drawing)).toStrictEqual({ ...record.cut!.before, selection: restored.document.selection.objectIds });
        expect(atomById(moleculeById(restored.document, "Na"), "na")).toMatchObject({ formalCharge: 1, markCharge: 1 });
        expect(graphIdentity(moleculeById(restored.document, "B"))).toStrictEqual(smilesIdentity("CC"));
      });
    });
  }

  describe("isolated Delete with the ethane far away", () => {
    const drawing = sodiumDrawing(0, "far");
    const opened = casePath(platform, "sodium-delete-isolated");
    const record: { before?: ReturnType<typeof preActionView>; deleteEvent?: boolean; after?: ChemDraftDocument;
      history?: { canUndo: string | null; canRedo: string | null } } = {};
    beforeAll(async () => {
      await withMountedWindow(platform, async app => {
        record.before = preActionView(await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName), drawing);
        const event = await app.key({ key: "Delete", code: "Delete" });
        record.deleteEvent = event.defaultPrevented;
        record.after = app.document();
        record.history = app.history();
      });
    }, SETUP_TIMEOUT);

    it("Delete removes Na and the far ethane keeps its chemistry", () => {
      expect(record.before!.selection).toStrictEqual(["Na"]);
      expect(record.deleteEvent).toBe(true);
      expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
      expect(record.after!.pages[0]!.objects.some(object => object.id === "Na")).toBe(false);
      expect(storedMoleculeRecord(record.after!, "B")).toStrictEqual(record.before!.witness);
    });

    it("delete-leaves-charge-mark | mounted isolated Delete | removes Na's mark", () => {
      expect(marksIn(record.after!).map(mark => mark.id)).toStrictEqual([]);
    });
  });
});

/**
 * Step 1's shared Cut driver. Shortcut resolution and the clipboard event are separate observations
 * on two equivalent freshly opened drawings: jsdom raises no native `cut` for a keydown, and a cut is
 * never synthesized because a chord did or did not resolve.
 */
async function driveCut(platform: Platform, drawing: SodiumDrawing, base: string, undoChord: KeyboardEventInit) {
  const macosNormal: KeyboardEventLike = { key: "x", metaKey: true, ctrlKey: false };
  const windowsNormal: KeyboardEventLike = { key: "x", metaKey: false, ctrlKey: true };
  const normal = platform === "macos" ? macosNormal : windowsNormal;
  const opposite = platform === "macos" ? windowsNormal : macosNormal;
  const first = casePath(platform, `${base}-shortcut`);
  const keydown = await withMountedWindow(platform, async app => {
    const installed = await app.openNativeEnvelope(drawing.contents, first.path, first.displayName);
    const mountedDocument = installed.document;
    // The registry the mounted window builds (MainWindow's `toolsetRegistry`, `layerActions`,
    // `quickActions`, `toolCommandSpecs`, `shortcutCommands` and `shortcutRegistry`), from the same
    // exported inputs: the toolbar catalog's registry filtered for compound layouts and for this
    // session's unavailable commands, the layer actions without the desktop-only conditions command in
    // the browser runtime, and the saved keybinding overrides. One tab, no history, no fragment selection.
    const desktop = isDesktopRuntime();
    const compoundLayoutSettings = loadCompoundLayoutSettings();
    const shortcutOverrides = loadKeybindingSettings().overrides?.[KEYBINDING_SCHEME];
    const toolsetRegistry = sessionAvailableRegistry(
      compoundLayoutRegistry(createToolbarCatalog().registry(), compoundLayoutSettings.enabled, compoundLayoutSettings, desktop),
      sessionUnavailableCommandIds(undefined, desktop)
    );
    const registry = createDesktopShortcutRegistry(createMainWindowShortcutCommands({
      quickActions: enableLastDocumentCloseAction(createQuickActions(mountedDocument, workflow.getSelectedMolecule(mountedDocument), {
        canUndo: false, canRedo: false, hasMultipleTabs: false, hasMoleculeFragmentSelection: false
      })),
      layerActions: createLayerActions(mountedDocument, compoundLayoutSettings.enabled, compoundLayoutSettings)
        .filter(action => action.id !== "arrow.conditions" || desktop),
      toolCommandSpecs: applyKeybindingSchemeToCommands(
        withStandaloneDrawingToolCommands(getToolsetCommandSpecs(toolsetRegistry)), shortcutOverrides, platform)
    }, shortcutOverrides, platform), { platform, overrides: shortcutOverrides });
    const chord: KeyboardEventLike = { key: "x", code: "KeyX", metaKey: normal.metaKey, ctrlKey: normal.ctrlKey, altKey: false, shiftKey: false };
    const shortcut = {
      macosNormal: defaultClipboardShortcut(macosNormal, "macos"), windowsNormal: defaultClipboardShortcut(windowsNormal, "windows"),
      macosOpposite: defaultClipboardShortcut(windowsNormal, "macos"), windowsOpposite: defaultClipboardShortcut(macosNormal, "windows"),
      registryNormal: registry.resolve(normal), registryOpposite: registry.resolve(opposite),
      defaultNormal: defaultClipboardShortcut(normal, platform), defaultOpposite: defaultClipboardShortcut(opposite, platform),
      registryDispatched: registry.resolve(chord)
    };
    // The chord about to be dispatched must be Cut in the mounted registry, or the uncanceled keydown proves nothing.
    if (shortcut.registryDispatched !== "clipboard.cut") {
      throw new Error(`The ${platform} registry resolves the dispatched chord to ${String(shortcut.registryDispatched)}, not clipboard.cut`);
    }
    systemClipboardQueries.length = 0;
    const event = await app.key({ key: chord.key, code: chord.code, metaKey: chord.metaKey, ctrlKey: chord.ctrlKey, altKey: false, shiftKey: false });
    const mountedClipboardRoute = [...systemClipboardQueries];
    return {
      shortcut,
      keydown: {
        before: preActionView(installed, drawing), defaultPrevented: event.defaultPrevented, mountedClipboardRoute,
        objectsUnchanged: JSON.stringify(app.document().pages[0]!.objects) === JSON.stringify(mountedDocument.pages[0]!.objects),
        history: app.history()
      }
    };
  });
  const second = casePath(platform, `${base}-event`);
  const cut = await withMountedWindow(platform, async app => {
    const installed = await app.openNativeEnvelope(drawing.contents, second.path, second.displayName);
    const before = preActionView(installed, drawing);
    const copy = workflow.createSelectionClipboardPayload(installed.document);
    const copyPayload = copy && workflow.parseSelectionClipboardPayload(workflow.serializeSelectionClipboardPayload(copy));
    const data = clipboardDouble();
    const event = new Event("cut", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    await act(async () => { window.dispatchEvent(event); });
    const after = app.document();
    const historyAfterCut = app.history();
    const decoded = workflow.parseSelectionClipboardPayload(data.getData(workflow.CHEMDRAFT_SELECTION_CLIPBOARD_TYPE));
    const undo = await app.key(undoChord);
    return {
      before, copyPayload, decoded, defaultPrevented: event.defaultPrevented, after, historyAfterCut,
      undoPrevented: undo.defaultPrevented, restored: app.snapshot()
    };
  });
  return { ...keydown, cut };
}

// ---- Step 4: loose-mark-charges-neighbor (stage 4) ----

const SIGN_T: Point = { x: 200, y: 200 };
const PASTE_DELTA: Point = { x: -200, y: -203 };
type SignVariant = "tool" | "explicit-free" | "none";

/** Coordinates read back to 1e-9, so float noise from bounds arithmetic never decides a row. */
const exact = (value: number) => Math.round(value * 1e9) / 1e9;

/**
 * A page holding `objects`, then a + the charge tool places on blank canvas at `at` (committed), made
 * explicitly free for the explicit-free control and absent for the mark-free control.
 */
function signedDrawing(sign: SignVariant, at: Point, objects: readonly DocumentObject[], selection: readonly string[]) {
  const base = workflow.createPhase4Document("Loose sign");
  const pageId = base.pages[0]!.id;
  let document = base;
  for (const object of objects) document = applyPatch(document, { op: "addObject", pageId, object }, { now: phase4Timestamp });
  let markId: string | undefined;
  if (sign !== "none") {
    document = workflow.normalizeCommittedDocument(workflow.applyChargeToolAtPoint(document, 1, at));
    markId = marksIn(document)[0]!.id;
    if (sign === "explicit-free") {
      const free: Partial<ElectronMarkObject> = { atomAssociation: "explicit" };
      document = workflow.normalizeCommittedDocument(applyPatch(document, { op: "updateObject", objectId: markId, changes: free }, { now: phase4Timestamp }));
    }
  }
  document = workflow.normalizeCommittedDocument(applyPatch(document, { op: "setSelection", pageId, objectIds: [...selection] }, { now: phase4Timestamp }));
  return { document, markId, pageId, contents: workflow.createNativeSavePayload(document).contents };
}

/** The sign's committed owner (with map membership), its anchor and flag. */
function signView(document: ChemDraftDocument, markId: string) {
  const owners = workflow.committedElectronMarkAssignments(document.pages[0]!).anchorByMarkId;
  const mark = markById(document, markId);
  return { known: owners.has(markId), owner: owners.get(markId), anchor: mark.anchor, center: markCenterOf(mark) };
}

/** Every molecule `after` holds that `before` did not, read back by the real engine. */
function insertedMolecules(before: ChemDraftDocument, after: ChemDraftDocument) {
  const existing = new Set(objectIdsIn(before));
  return moleculesIn(after).filter(molecule => !existing.has(molecule.id)).map(molecule => ({
    id: molecule.id, rotation: molecule.rotation,
    atoms: molecule.atoms.map(atom => ({ id: atom.id, x: exact(atom.x), y: exact(atom.y), formalCharge: atom.formalCharge, markCharge: atom.markCharge ?? 0 })),
    bonds: molecule.bonds.map(bond => ({ id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order })),
    identity: graphIdentity(molecule)
  }));
}

/** The faithful copy each producer should make: one neutral CC with local b0/b1 at the target. */
function faithfulCopy(rotation: number) {
  return {
    rotation,
    atoms: [
      { id: "b0", x: 200, y: 197, formalCharge: 0, markCharge: 0 },
      { id: "b1", x: 222, y: 197, formalCharge: 0, markCharge: 0 }
    ],
    bonds: [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }],
    identity: smilesIdentity("CC")
  };
}
const withoutId = <T extends { id: string }>(items: readonly T[]) => items.map(({ id: _id, ...rest }) => rest);

/** The commit funnel's carry, normalization and chemistry guard, as MainWindow runs them for `policy`. */
function funnel(before: ChemDraftDocument, next: ChemDraftDocument, operation: "paste" | "duplicate") {
  const policy = preserveChemistry(operation);
  const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, policy));
  const refusals = policyChemistryRefusals(policy, {
    before, next, after, normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms
  });
  return { after, refusals };
}

function workflowPaste(angle: ElectronMarkAngle, sign: SignVariant) {
  const drawing = signedDrawing(sign, SIGN_T, [ethane("B", { x: 400, y: 400 }, { x: 422, y: 400 }, angle)], ["B"]);
  const payload = workflow.createSelectionClipboardPayload(drawing.document);
  if (!payload) throw new Error("Selecting B gave no clipboard payload");
  const point = { x: payload.bounds.centerX + PASTE_DELTA.x, y: payload.bounds.centerY + PASTE_DELTA.y };
  const warnings: string[] = [];
  const next = workflow.pasteSelectionClipboardPayload(drawing.document, payload, point, warnings);
  return { drawing, payload, warnings, next, ...funnel(drawing.document, next, "paste") };
}

const DUPLICATE_REFUSAL = 'Cannot duplicate molecule "B" without changing chemistry: the copy\'s atom "b0" would have charge 1 and 0 radical marks instead of 0 and 0.';

function workflowDuplicate(angle: ElectronMarkAngle, sign: SignVariant, destination: "target" | "clear" = "target") {
  const [b0, b1] = destination === "target"
    ? [{ x: 176, y: 173 }, { x: 198, y: 173 }] : [{ x: 400, y: 400 }, { x: 422, y: 400 }];
  const drawing = signedDrawing(sign, SIGN_T, [ethane("B", b0, b1, angle)], ["B"]);
  const warnings: string[] = [];
  const next = workflow.duplicateSelectedDocumentObjects(drawing.document, undefined, warnings);
  return { drawing, warnings, next, ...funnel(drawing.document, next, "duplicate") };
}

/**
 * The stage 4 relationship for a copy aimed at T: exactly one faithful neutral copy, and the sign keeps
 * its place and anchor with no owner. Observed and expected records are both built before the test.
 */
function faithfulCopyComparison(before: ChemDraftDocument, after: ChemDraftDocument, markId: string, rotation: number) {
  return {
    observed: { added: withoutId(insertedMolecules(before, after)), sign: signView(after, markId) },
    expected: { added: [faithfulCopy(rotation)], sign: { ...signView(before, markId), owner: undefined } }
  };
}

/**
 * The complete record of a sign with no effective owner: resolved by the committed owner map and mapped to
 * no atom (present with `undefined`, as `committedElectronMarkAssignments` records a free mark), its point
 * anchor and center.
 */
const freeSignAt = (at: Point) => ({ known: true, owner: undefined, anchor: { kind: "point", point: at }, center: at });

/** Raw distance from T to every atom on the page before the action. */
const rawAtomDistances = (document: ChemDraftDocument) =>
  moleculesIn(document).flatMap(molecule => molecule.atoms.map(atom => pointDistance(atom, SIGN_T)));

describe("loose-mark-charges-neighbor: workflow Paste and Duplicate with the same commit policy", () => {
  useRealRdkit();
  for (const angle of reportAngles) {
    describe(`Paste of B at ${angle}°`, () => {
      const outcome = workflowPaste(angle, "tool");
      it("the tool's + on blank canvas has no effective owner and B is distant before the paste", () => {
        expect(signView(outcome.drawing.document, outcome.drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
        expect(markById(outcome.drawing.document, outcome.drawing.markId!).anchor).toStrictEqual({ kind: "point", point: SIGN_T });
        expect(Math.min(...rawAtomDistances(outcome.drawing.document))).toBeGreaterThan(200);
        expect(outcome.payload.objects.map(object => object.id)).toStrictEqual(["B"]);
      });

      it("pastes one copy of B whose raw b0 and b1 sit 3 and √493 px from T, without a refusal", () => {
        const added = insertedMolecules(outcome.drawing.document, outcome.after);
        expect(added).toHaveLength(1);
        expect(added[0]!.id).not.toBe("B");
        expect(added[0]!.atoms.map(atom => [atom.id, atom.x, atom.y])).toStrictEqual([["b0", 200, 197], ["b1", 222, 197]]);
        expect(pointDistance(added[0]!.atoms[0]!, SIGN_T)).toBeCloseTo(3, 9);
        expect(pointDistance(added[0]!.atoms[1]!, SIGN_T)).toBeCloseTo(Math.sqrt(493), 9);
        expect(outcome.refusals).toStrictEqual([]);
        expect(outcome.warnings).toStrictEqual([]);
        expect(storedMoleculeRecord(outcome.after, "B")).toStrictEqual(storedMoleculeRecord(outcome.drawing.document, "B"));
      });

      // The stage 4 flip removes this temporary defect pin.
      it(`loose-mark-charges-neighbor | workflow Paste | ${angle}° | stage 4 defect, pinned`, () => {
        const added = insertedMolecules(outcome.drawing.document, outcome.after)[0]!;
        expect({ owner: signView(outcome.after, outcome.drawing.markId!).owner, charges: added.atoms.map(atom => atom.formalCharge) })
          .toStrictEqual({ owner: { objectId: added.id, atomId: "b0" }, charges: [1, 0] });
      });

      const flip: { observed?: unknown; expected?: unknown } = {};
      beforeAll(() => { Object.assign(flip, faithfulCopyComparison(outcome.drawing.document, outcome.after, outcome.drawing.markId!, angle)); });
      it.fails(`loose-mark-charges-neighbor | workflow Paste | flip stage 4 | ${angle}°`, () => {
        expect(flip.observed).toStrictEqual(flip.expected);
      });
    });

    describe(`Duplicate of B at ${angle}°`, () => {
      const outcome = workflowDuplicate(angle, "tool");
      it("the tool's + has no effective owner and B's nearest raw atom is at least 27 px away before the duplicate", () => {
        expect(signView(outcome.drawing.document, outcome.drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
        expect(Math.min(...rawAtomDistances(outcome.drawing.document))).toBeGreaterThanOrEqual(27);
        expect(outcome.drawing.document.selection.objectIds).toStrictEqual(["B"]);
      });

      // Retire this characterization when the faithful copy succeeds (stage 4).
      it(`loose-mark-charges-neighbor | workflow Duplicate refusal | ${angle}° | stage 4 defect, pinned`, () => {
        expect(outcome.warnings).toStrictEqual([DUPLICATE_REFUSAL]);
        expect(outcome.next).toBe(outcome.drawing.document);
        expect(insertedMolecules(outcome.drawing.document, outcome.after)).toStrictEqual([]);
      });

      const flip: { observed?: unknown; expected?: unknown } = {};
      beforeAll(() => { Object.assign(flip, faithfulCopyComparison(outcome.drawing.document, outcome.after, outcome.drawing.markId!, angle)); });
      it.fails(`loose-mark-charges-neighbor | workflow Duplicate | flip stage 4 | ${angle}°`, () => {
        expect(flip.observed).toStrictEqual(flip.expected);
      });
    });

    it(`controls at ${angle}°: mark-free and explicit-free signs paste and duplicate the faithful copy`, () => {
      for (const sign of ["none", "explicit-free"] as const) {
        for (const outcome of [workflowPaste(angle, sign), workflowDuplicate(angle, sign)]) {
          const added = insertedMolecules(outcome.drawing.document, outcome.after);
          expect(outcome.refusals).toStrictEqual([]);
          expect(outcome.warnings).toStrictEqual([]);
          expect(added).toHaveLength(1);
          expect(added[0]!.id).not.toBe("B");
          expect(withoutId(added)).toStrictEqual([faithfulCopy(angle)]);
          expect(storedMoleculeRecord(outcome.after, "B")).toStrictEqual(storedMoleculeRecord(outcome.drawing.document, "B"));
          if (outcome.drawing.markId) {
            expect(signView(outcome.after, outcome.drawing.markId)).toStrictEqual(signView(outcome.drawing.document, outcome.drawing.markId));
            const { known, owner } = signView(outcome.after, outcome.drawing.markId);
            expect({ known, owner }).toStrictEqual({ known: true, owner: undefined });
          }
        }
      }
    });

    it(`control at ${angle}°: Duplicate to a clear destination commits a normal copy beside the tool's +`, () => {
      const outcome = workflowDuplicate(angle, "tool", "clear");
      expect(outcome.warnings).toStrictEqual([]);
      expect(outcome.refusals).toStrictEqual([]);
      const added = insertedMolecules(outcome.drawing.document, outcome.after);
      expect(added.map(molecule => molecule.atoms.map(atom => [atom.id, atom.x, atom.y, atom.formalCharge])))
        .toStrictEqual([[["b0", 424, 424, 0], ["b1", 446, 424, 0]]]);
      expect(added[0]!.identity).toStrictEqual(smilesIdentity("CC"));
      expect(storedMoleculeRecord(outcome.after, "B")).toStrictEqual(storedMoleculeRecord(outcome.drawing.document, "B"));
      expect(signView(outcome.after, outcome.drawing.markId!)).toStrictEqual(signView(outcome.drawing.document, outcome.drawing.markId!));
      expect(signView(outcome.after, outcome.drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
    });
  }
});

type PlacementKind = "bond" | "chain" | "ring";
const PLACEMENT_TOOL: Record<PlacementKind, string> = { bond: "tool.bond", chain: "tool.chain", ring: "tool.cyclohexane" };
const PLACEMENT_STROKE: Record<PlacementKind, [Point, Point]> = {
  bond: [{ x: 200, y: 200 }, { x: 222, y: 200 }],
  chain: [{ x: 200, y: 200 }, { x: 288, y: 200 }],
  ring: [{ x: 220, y: 200 }, { x: 220, y: 200 }]
};
const PLACEMENT_SMILES: Record<PlacementKind, string> = { bond: "CC", chain: "CCCCCC", ring: "C1CCCCC1" };

/** The exact connected graph each mark-free placement installs, written out independently. */
function expectedPlacementGraph(kind: PlacementKind) {
  const id = (index: number) => `atom_${String(index + 1).padStart(3, "0")}`;
  const degrees = (value: number) => value * Math.PI / 180;
  let points: Point[];
  if (kind === "bond") points = [{ x: 200, y: 200 }, { x: 222, y: 200 }];
  else if (kind === "chain") {
    points = [{ x: 200, y: 200 }];
    for (let j = 1; j <= 5; j += 1) {
      const previous = points[j - 1]!, angle = degrees((j % 2 === 0 ? 1 : -1) * 30);
      points.push({ x: previous.x + 22 * Math.cos(angle), y: previous.y + 22 * Math.sin(angle) });
    }
  } else {
    points = [0, 1, 2, 3, 4, 5].map(k => ({ x: 220 + 22 * Math.cos(degrees(-90 + 60 * k)), y: 200 + 22 * Math.sin(degrees(-90 + 60 * k)) }));
  }
  const pairs = kind === "ring" ? [0, 1, 2, 3, 4, 5].map(k => [k, (k + 1) % 6] as const)
    : points.slice(1).map((_point, index) => [index, index + 1] as const);
  return {
    atoms: points.map((point, index) => ({ id: id(index), x: exact(point.x), y: exact(point.y) })),
    bonds: pairs.map(([from, to]) => [id(from), id(to)].sort().join("-") + ":single").sort()
  };
}
/** The installed graph in the same terms, with its first atom (the placement's first local atom). */
function installedGraph(molecule: { atoms: Array<{ id: string; x: number; y: number }>; bonds: Array<{ fromAtomId: string; toAtomId: string; order: string }> }) {
  return {
    atoms: molecule.atoms.map(atom => ({ id: atom.id, x: atom.x, y: atom.y })),
    bonds: molecule.bonds.map(bond => [bond.fromAtomId, bond.toAtomId].sort().join("-") + `:${bond.order}`).sort()
  };
}

describe.each(reportPlatforms)("loose-mark-charges-neighbor: mounted Paste and Duplicate (%s)", platform => {
  useRealRdkit();
  for (const angle of reportAngles) {
    for (const sign of ["tool", "none", "explicit-free"] as const) {
      describe(`Paste of B at ${angle}° with ${sign === "tool" ? "the tool's loose +" : sign === "none" ? "no sign (mark-free run)" : "an explicitly free + (control)"}`, () => {
        const drawing = signedDrawing(sign, SIGN_T, [ethane("B", { x: 400, y: 400 }, { x: 422, y: 400 }, angle)], []);
        const opened = casePath(platform, `paste-${sign}-${angle}`);
        const record: {
          installed?: AgentSnapshot; payloadIds?: string[]; target?: Point; client?: Point; pageOrigin?: Point; scale?: number;
          defaultPrevented?: boolean; after?: ChemDraftDocument; status?: string; history?: { canUndo: string | null; canRedo: string | null };
          added?: ReturnType<typeof insertedMolecules>; flip?: ReturnType<typeof faithfulCopyComparison>;
          undo?: Awaited<ReturnType<typeof observeUndo>>;
        } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            const installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
            record.installed = installed;
            const payload = workflow.createSelectionClipboardPayload(
              workflow.selectDocumentObjects(installed.document, installed.document.pages[0]!.id, ["B"]));
            if (!payload) throw new Error("Selecting B gave no clipboard payload");
            record.payloadIds = payload.objects.map(object => object.id);
            const target = { x: payload.bounds.centerX + PASTE_DELTA.x, y: payload.bounds.centerY + PASTE_DELTA.y };
            record.target = target;
            record.client = app.clientPoint(target);
            const rect = app.page().getBoundingClientRect();
            record.pageOrigin = { x: rect.left, y: rect.top };
            record.scale = app.scale();
            await app.pointer("pointermove", target, { target: app.canvas() });
            const data = clipboardDouble([[workflow.CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, workflow.serializeSelectionClipboardPayload(payload)]]);
            const event = new Event("paste", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "clipboardData", { value: data });
            await act(async () => { window.dispatchEvent(event); });
            record.defaultPrevented = event.defaultPrevented;
            await waitUntil(() => moleculesIn(app.document()).length === 2, "the pasted copy");
            record.after = app.document();
            record.status = app.status();
            record.history = app.history();
            record.added = insertedMolecules(installed.document, record.after);
            if (drawing.markId) record.flip = faithfulCopyComparison(installed.document, record.after, drawing.markId, angle);
            record.undo = await observeUndo(app);
          });
        }, SETUP_TIMEOUT);

        it("aims the first paste with the native selection flavor at the client point of payload center plus (−200, −203)", () => {
          expect(record.payloadIds).toStrictEqual(["B"]);
          expect(record.pageOrigin).toStrictEqual(PAGE_ORIGIN);
          expect(record.client).toStrictEqual({ x: PAGE_ORIGIN.x + record.target!.x * record.scale!, y: PAGE_ORIGIN.y + record.target!.y * record.scale! });
          expect(record.defaultPrevented).toBe(true);
          expect(record.status).toBe("Pasted ChemDraft selection");
          expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
        });

        it("installs one copy of B at raw b0 (200, 197) and b1 (222, 197) after insertion, pointer placement and clamp", () => {
          expect(record.added).toHaveLength(1);
          expect(record.added![0]!.id).not.toBe("B");
          expect(record.added![0]!.atoms.map(atom => [atom.id, atom.x, atom.y])).toStrictEqual([["b0", 200, 197], ["b1", 222, 197]]);
          expect(record.added![0]!.rotation).toBe(angle);
          expect(storedMoleculeRecord(record.after!, "B")).toStrictEqual(storedMoleculeRecord(record.installed!.document, "B"));
        });

        if (sign === "none") {
          it("mark-free run: the copy is the faithful neutral CC", () => {
            expect(withoutId(record.added!)).toStrictEqual([faithfulCopy(angle)]);
          });
        } else if (sign === "explicit-free") {
          it("explicit-free control: commits the faithful copy as one Undo step, leaving B and the free sign unchanged", () => {
            expect(signView(record.installed!.document, drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
            expect(withoutId(record.added!)).toStrictEqual([faithfulCopy(angle)]);
            expect(signView(record.after!, drawing.markId!)).toStrictEqual(signView(record.installed!.document, drawing.markId!));
            expect(storedMarkRecord(record.after!, drawing.markId!)).toStrictEqual(storedMarkRecord(record.installed!.document, drawing.markId!));
            expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
            expect(record.undo!.after.pages[0]!.objects).toStrictEqual(record.installed!.document.pages[0]!.objects);
            expect(record.undo!.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "true" });
          });
        } else {
          it("the tool's + is loose with no effective owner before the paste", () => {
            expect(signView(record.installed!.document, drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
          });

          // The stage 4 flip removes this temporary defect pin.
          it(`loose-mark-charges-neighbor | mounted Paste | ${angle}° | stage 4 defect, pinned`, () => {
            expect({ owner: signView(record.after!, drawing.markId!).owner, charges: record.added![0]!.atoms.map(atom => atom.formalCharge) })
              .toStrictEqual({ owner: { objectId: record.added![0]!.id, atomId: "b0" }, charges: [1, 0] });
          });

          it.fails(`loose-mark-charges-neighbor | mounted Paste | flip stage 4 | ${angle}°`, () => {
            expect(record.flip!.observed).toStrictEqual(record.flip!.expected);
          });
        }
      });
    }

    for (const sign of ["tool", "none", "explicit-free"] as const) {
      describe(`Duplicate of B at ${angle}° with ${sign === "tool" ? "the tool's loose +" : sign === "none" ? "no sign" : "an explicitly free +"}`, () => {
        const drawing = signedDrawing(sign, SIGN_T, [ethane("B", { x: 176, y: 173 }, { x: 198, y: 173 }, angle)], ["B"]);
        const opened = casePath(platform, `duplicate-${sign}-${angle}`);
        const record: {
          installed?: AgentSnapshot; after?: ChemDraftDocument; status?: string; history?: { canUndo: string | null; canRedo: string | null };
          added?: ReturnType<typeof insertedMolecules>; flip?: ReturnType<typeof faithfulCopyComparison>;
        } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            record.installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
            await app.command("layout.duplicate");
            record.after = app.document();
            record.status = app.status();
            record.history = app.history();
            record.added = insertedMolecules(record.installed.document, record.after);
            if (drawing.markId) record.flip = faithfulCopyComparison(record.installed.document, record.after, drawing.markId, angle);
          });
        }, SETUP_TIMEOUT);

        it("starts from the opened file with B alone selected", () => {
          expect(record.installed!.document.selection.objectIds).toStrictEqual(["B"]);
        });

        if (sign === "tool") {
          // Retire this characterization when the faithful copy succeeds (stage 4).
          it(`loose-mark-charges-neighbor | mounted Duplicate refusal | ${angle}° | stage 4 defect, pinned`, () => {
            expect(record.status).toContain(DUPLICATE_REFUSAL);
            expect(record.added).toStrictEqual([]);
            expect(record.history).toStrictEqual({ canUndo: "false", canRedo: "false" });
            expect(record.after!.pages[0]!.objects).toStrictEqual(record.installed!.document.pages[0]!.objects);
          });

          it.fails(`loose-mark-charges-neighbor | mounted Duplicate | flip stage 4 | ${angle}°`, () => {
            expect(record.flip!.observed).toStrictEqual(record.flip!.expected);
          });
        } else {
          it("commits the faithful copy as one Undo step, leaving B and any sign unchanged", () => {
            expect(withoutId(record.added!)).toStrictEqual([faithfulCopy(angle)]);
            expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
            expect(storedMoleculeRecord(record.after!, "B")).toStrictEqual(storedMoleculeRecord(record.installed!.document, "B"));
            if (drawing.markId) {
              expect(signView(record.installed!.document, drawing.markId)).toStrictEqual(freeSignAt(SIGN_T));
              expect(signView(record.after!, drawing.markId)).toStrictEqual(signView(record.installed!.document, drawing.markId));
            }
          });
        }
      });
    }

    describe(`Duplicate of B at ${angle}° to a clear destination beside the tool's loose + (control)`, () => {
      const drawing = signedDrawing("tool", SIGN_T, [ethane("B", { x: 400, y: 400 }, { x: 422, y: 400 }, angle)], ["B"]);
      const opened = casePath(platform, `duplicate-clear-${angle}`);
      const record: {
        installed?: AgentSnapshot; after?: ChemDraftDocument; status?: string; history?: { canUndo: string | null; canRedo: string | null };
        added?: ReturnType<typeof insertedMolecules>; undo?: Awaited<ReturnType<typeof observeUndo>>;
      } = {};
      beforeAll(async () => {
        await withMountedWindow(platform, async app => {
          record.installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
          await app.command("layout.duplicate");
          record.after = app.document();
          record.status = app.status();
          record.history = app.history();
          record.added = insertedMolecules(record.installed.document, record.after);
          record.undo = await observeUndo(app);
        });
      }, SETUP_TIMEOUT);

      it("commits a normal neutral copy at the default offset as one Undo step, leaving B and the free sign unchanged", () => {
        expect(record.installed!.document.selection.objectIds).toStrictEqual(["B"]);
        expect(signView(record.installed!.document, drawing.markId!)).toStrictEqual(freeSignAt(SIGN_T));
        expect(record.status).not.toContain("Cannot duplicate");
        expect(record.added!.map(molecule => molecule.atoms.map(atom => [atom.id, atom.x, atom.y, atom.formalCharge])))
          .toStrictEqual([[["b0", 424, 424, 0], ["b1", 446, 424, 0]]]);
        expect(record.added![0]!.id).not.toBe("B");
        expect(record.added![0]!.identity).toStrictEqual(smilesIdentity("CC"));
        expect(storedMoleculeRecord(record.after!, "B")).toStrictEqual(storedMoleculeRecord(record.installed!.document, "B"));
        expect(signView(record.after!, drawing.markId!)).toStrictEqual(signView(record.installed!.document, drawing.markId!));
        expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
        expect(record.undo!.after.pages[0]!.objects).toStrictEqual(record.installed!.document.pages[0]!.objects);
        expect(record.undo!.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "true" });
      });
    });
  }
});

describe.each(reportPlatforms)("loose-mark-charges-neighbor: mounted bond, chain and ring placement (%s)", platform => {
  useRealRdkit();
  const witnessFor = (angle: ElectronMarkAngle) => ethane("W", { x: 600, y: 500 }, { x: 622, y: 500 }, angle);
  const firstAtom = (kind: PlacementKind) => {
    const first = expectedPlacementGraph(kind).atoms[0]!;
    return { x: first.x, y: first.y };
  };

  async function place(app: MountedWindow, kind: PlacementKind) {
    const [start, end] = PLACEMENT_STROKE[kind];
    await app.command(PLACEMENT_TOOL[kind]);
    const tool = app.snapshot().activeToolCommandId;
    const clients = [app.clientPoint(start), app.clientPoint(end)];
    await app.pointer("pointerdown", start, { target: app.page() });
    if (end.x !== start.x || end.y !== start.y) await app.pointer("pointermove", end, { target: app.page(), buttons: 1 });
    await app.pointer("pointerup", end, { target: app.page() });
    return { tool, clients };
  }

  for (const kind of ["bond", "chain", "ring"] as const) {
    describe(`${kind} on a page with no sign (control)`, () => {
      const drawing = signedDrawing("none", SIGN_T, [witnessFor(0)], []);
      const opened = casePath(platform, `place-${kind}-control`);
      const record: { installed?: AgentSnapshot; placed?: Awaited<ReturnType<typeof place>>; added?: ReturnType<typeof insertedMolecules>;
        history?: { canUndo: string | null; canRedo: string | null }; scale?: number } = {};
      beforeAll(async () => {
        await withMountedWindow(platform, async app => {
          record.installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
          record.scale = app.scale();
          record.placed = await place(app, kind);
          record.added = insertedMolecules(record.installed.document, app.document());
          record.history = app.history();
        });
      }, SETUP_TIMEOUT);

      it("converts each page endpoint to the client point page rect + point × scale", () => {
        const [start, end] = PLACEMENT_STROKE[kind];
        expect(record.placed!.tool).toBe(PLACEMENT_TOOL[kind]);
        expect(record.placed!.clients).toStrictEqual([start, end].map(point => ({
          x: PAGE_ORIGIN.x + point.x * record.scale!, y: PAGE_ORIGIN.y + point.y * record.scale!
        })));
      });

      it(`installs exactly the expected connected graph (${PLACEMENT_SMILES[kind]}) as one Undo step`, () => {
        expect(record.added).toHaveLength(1);
        expect(installedGraph(record.added![0]!)).toStrictEqual(expectedPlacementGraph(kind));
        if (kind === "bond") expect(record.added![0]!.bonds).toStrictEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]);
        expect(record.added![0]!.identity).toStrictEqual(smilesIdentity(PLACEMENT_SMILES[kind]));
        expect(record.added![0]!.atoms.every(atom => atom.formalCharge === 0 && atom.markCharge === 0)).toBe(true);
        expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
      });
    });

    for (const angle of reportAngles) {
      for (const sign of ["tool", "explicit-free"] as const) {
        describe(`${kind} drawn from the ${sign === "tool" ? "tool's loose" : "explicitly free"} + with the witness at ${angle}°`, () => {
          const drawing = signedDrawing(sign, firstAtom(kind), [witnessFor(angle)], []);
          const opened = casePath(platform, `place-${kind}-${sign}-${angle}`);
          const record: { installed?: AgentSnapshot; added?: ReturnType<typeof insertedMolecules>; after?: ChemDraftDocument;
            history?: { canUndo: string | null; canRedo: string | null }; flip?: { observed: unknown; expected: unknown } } = {};
          beforeAll(async () => {
            await withMountedWindow(platform, async app => {
              record.installed = await app.openNativeEnvelope(drawing.contents, opened.path, opened.displayName);
              await place(app, kind);
              record.after = app.document();
              record.history = app.history();
              record.added = insertedMolecules(record.installed.document, record.after);
              record.flip = {
                observed: { identity: record.added[0]?.identity, sign: signView(record.after, drawing.markId!) },
                expected: { identity: smilesIdentity(PLACEMENT_SMILES[kind]), sign: { ...signView(record.installed.document, drawing.markId!), owner: undefined } }
              };
            });
          }, SETUP_TIMEOUT);

          it("the + sits on the placement's first raw atom center with no effective owner, and the witness is distant", () => {
            expect(signView(record.installed!.document, drawing.markId!)).toStrictEqual(freeSignAt(firstAtom(kind)));
            const witness = moleculeById(record.installed!.document, "W");
            expect(witness.rotation).toBe(angle);
            const sign = signView(record.installed!.document, drawing.markId!).center;
            const rawDistances = witness.atoms.map(atom => pointDistance(atom, sign));
            const shownDistances = witness.atoms.map(atom => pointDistance(transformPointForObject(witness, atom), sign));
            expect(Math.min(...rawDistances, ...shownDistances)).toBeGreaterThan(200);
          });

          it("the placement on blank canvas installs the expected connected graph and geometry", () => {
            expect(record.added).toHaveLength(1);
            expect(installedGraph(record.added![0]!)).toStrictEqual(expectedPlacementGraph(kind));
            expect(storedMoleculeRecord(record.after!, "W")).toStrictEqual(storedMoleculeRecord(record.installed!.document, "W"));
            expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
          });

          if (sign === "explicit-free") {
            it("an explicitly free sign leaves the graph neutral and stays free", () => {
              expect(record.flip!.observed).toStrictEqual(record.flip!.expected);
            });
          } else {
            // The stage 4 flip removes this temporary defect pin.
            it(`loose-mark-charges-neighbor | mounted ${kind} placement | ${angle}° | stage 4 defect, pinned`, () => {
              expect({ owner: signView(record.after!, drawing.markId!).owner, firstCharge: record.added![0]!.atoms[0]!.formalCharge })
                .toStrictEqual({ owner: { objectId: record.added![0]!.id, atomId: "atom_001" }, firstCharge: 1 });
            });

            it.fails(`loose-mark-charges-neighbor | mounted ${kind} placement | flip stage 4 | ${angle}°`, () => {
              expect(record.flip!.observed).toStrictEqual(record.flip!.expected);
            });
          }
        });
      }
    }
  }
});

// ---- Step 5: unanchored-mark-rotated-molecule (stage 4) and the rotated old file (stage 5) ----

const WIDE_PIVOT: Point = { x: 200, y: 200 };
const WIDE_SIGN: Point = { x: 244, y: 202 };

/** Wide C–O (C (160, 200), O (240, 200), frame center (200, 200)) with its frame turned by `angle`. */
function wideCarbonOxygen(angle: ElectronMarkAngle, oxygenCharge: number): MoleculeObject {
  return plainMolecule("A", [
    { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
    { id: "o", element: "O", x: 240, y: 200, formalCharge: oxygenCharge, ...(oxygenCharge === 0 ? {} : { markCharge: oxygenCharge }) }
  ], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }], angle);
}

function documentWith(objects: readonly DocumentObject[], title: string): ChemDraftDocument {
  const base = workflow.createPhase4Document(title);
  const pageId = base.pages[0]!.id;
  let document = base;
  for (const object of objects) document = applyPatch(document, { op: "addObject", pageId, object }, { now: phase4Timestamp });
  return applyPatch(document, { op: "setSelection", pageId, objectIds: [] }, { now: phase4Timestamp });
}

type FirstMark = "charge" | "dot" | "lone pair";
const FIRST_MARK_TOOL: Record<FirstMark, string> = { charge: "tool.minus", dot: "tool.radical", "lone pair": "tool.lonePair" };
const FIRST_MARK_ATOM: Record<FirstMark, string> = { charge: "o", dot: "c", "lone pair": "o" };
const FIRST_MARK_KIND: Record<FirstMark, ElectronMarkObject["markKind"]> = { charge: "charge", dot: "radical-dot", "lone pair": "lone-pair" };
const FIRST_MARK_SMILES: Record<FirstMark, string> = { charge: "C[O-]", dot: "[CH2]O", "lone pair": "CO" };

/** Whether a mark's literal record carries the association flag, and its value. */
const storedFlag = (document: ChemDraftDocument, markId: string) => {
  const fields = storedMarkFields(document, markId);
  return { present: fields.hasAtomAssociation, value: fields.atomAssociation };
};

/** The follow input: the accepted unturned O link moved to center (244, 202), its flag kept as written. */
function followStart(accepted: ChemDraftDocument, markId: string): ChemDraftDocument {
  const mark = markById(accepted, markId);
  const placed: Partial<ElectronMarkObject> = { x: WIDE_SIGN.x - mark.width / 2, y: WIDE_SIGN.y - mark.height / 2 };
  return workflow.normalizeCommittedDocument(applyPatch(accepted, { op: "updateObject", objectId: markId, changes: placed }, { now: phase4Timestamp }));
}

/** What a committed follow left: the input's flag and O, then the host's chemistry and the mark's place and link. */
function followView(start: ChemDraftDocument, after: ChemDraftDocument, markId: string) {
  const host = moleculeById(after, "A");
  return {
    startFlag: storedFlag(start, markId), startOxygen: atomChemistry(moleculeById(start, "A"), "o"),
    oxygen: atomChemistry(host, "o"), carbon: atomChemistry(host, "c"), identity: graphIdentity(host),
    rotation: host.rotation, center: markCenterOf(markById(after, markId)), anchor: markById(after, markId).anchor,
    texts: textsIn(after).map(text => text.text)
  };
}

/** A preserving scripted turn of the host and the center (244, 202) about (200, 200), committed with follow. */
function scriptedFollow(start: ChemDraftDocument, markId: string, angle: ElectronMarkAngle) {
  const mark = markById(start, markId);
  const turned = turnAbout(WIDE_SIGN, WIDE_PIVOT, angle);
  const moved: Partial<ElectronMarkObject> = { x: turned.x - mark.width / 2, y: turned.y - mark.height / 2 };
  const next = applyPatches(start, [
    { op: "updateObject", objectId: "A", changes: { rotation: angle } },
    { op: "updateObject", objectId: markId, changes: moved }
  ], { now: phase4Timestamp });
  const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(start, next, PRESERVE_CHEMISTRY));
  const refusals = policyChemistryRefusals(PRESERVE_CHEMISTRY, {
    before: start, next, after, normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms
  });
  return { ...followView(start, after, markId), refusals };
}

describe.each(reportPlatforms)("unanchored-mark-rotated-molecule: first marks placed by the real tools (%s)", platform => {
  useRealRdkit();
  for (const markName of ["charge", "dot", "lone pair"] as const) {
    for (const angle of reportAngles) {
      describe(`first ${markName} on a fresh ${angle}° host`, () => {
        const host = documentWith([wideCarbonOxygen(angle, 0)], "Wide C-O");
        const opened = casePath(platform, `first-${markName.replace(" ", "-")}-${angle}`);
        const followOpened = casePath(platform, `first-${markName.replace(" ", "-")}-${angle}-follow`);
        const atomId = FIRST_MARK_ATOM[markName];
        const withFollow = markName === "charge" && angle === 0;
        const record: {
          installed?: AgentSnapshot; hover?: Point; after?: ChemDraftDocument; added?: ElectronMarkObject[]; flag?: unknown;
          history?: { canUndo: string | null; canRedo: string | null };
          textFollow?: {
            start: ChemDraftDocument; installed: AgentSnapshot; after: ChemDraftDocument;
            history: { canUndo: string | null; canRedo: string | null }; undo: Awaited<ReturnType<typeof observeUndo>>;
          };
        } = {};
        const views: {
          acceptedFlag?: ReturnType<typeof storedFlag>;
          follow?: Array<ReturnType<typeof followView> & { refusals?: ReturnType<typeof policyChemistryRefusals> }>;
          installedFollowFlag?: ReturnType<typeof storedFlag>;
        } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            record.installed = await app.openNativeEnvelope(workflow.createNativeSavePayload(host).contents, opened.path, opened.displayName);
            const molecule = moleculeById(record.installed.document, "A");
            const point = transformPointForObject(molecule, atomById(molecule, atomId));
            record.hover = point;
            await app.command(FIRST_MARK_TOOL[markName]);
            await app.pointer("pointermove", point);
            await app.pointer("pointerdown", point);
            await app.pointer("pointerup", point);
            record.after = app.document();
            record.history = app.history();
            const existing = new Set(objectIdsIn(record.installed.document));
            record.added = marksIn(record.after).filter(mark => !existing.has(mark.id));
            record.flag = record.added[0]?.atomAssociation;
            if (withFollow && record.added.length === 1) {
              // At 0° the unrelated commit is a real distant text edit in the mounted window, on the follow
              // input opened as a file, with its Undo history.
              const start = followStart(record.after, record.added[0]!.id);
              const installed = await app.openNativeEnvelope(workflow.createNativeSavePayload(start).contents,
                followOpened.path, followOpened.displayName);
              await commitTextNote(app);
              const after = app.document();
              const history = app.history();
              record.textFollow = { start, installed, after, history, undo: await observeUndo(app) };
            }
          });
        }, SETUP_TIMEOUT);
        beforeAll(() => {
          if (!withFollow) return;
          const markId = record.added![0]!.id;
          const textFollow = record.textFollow!;
          views.acceptedFlag = storedFlag(record.after!, markId);
          views.installedFollowFlag = storedFlag(textFollow.installed.document, markId);
          const start = textFollow.start;
          views.follow = reportAngles.map(turn => turn === 0 ? followView(textFollow.installed.document, textFollow.after, markId)
            : scriptedFollow(start, markId, turn));
        });

        it(`the ${markName} tool places one mark on the hovered atom as one Undo step, with the expected chemistry`, () => {
          expect(marksIn(record.installed!.document)).toStrictEqual([]);
          expect(record.added!.map(mark => [mark.markKind, mark.anchor])).toStrictEqual([
            [FIRST_MARK_KIND[markName], { kind: "atom", objectId: "A", atomId }]
          ]);
          expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
          const molecule = moleculeById(record.after!, "A");
          expect(graphIdentity(molecule)).toStrictEqual(smilesIdentity(FIRST_MARK_SMILES[markName]));
          if (markName === "charge") expect(atomById(molecule, "o")).toMatchObject({ formalCharge: -1, markCharge: -1 });
          if (markName === "dot") expect(atomById(molecule, "c")).toMatchObject({ formalCharge: 0, markRadicals: 1 });
        });

        if (angle === 0 && markName !== "lone pair") {
          // The stage 4 flip removes this temporary defect pin.
          it(`unanchored-mark-rotated-molecule | first ${markName} | 0° | stage 4 defect, pinned`, () => {
            expect(record.flag).toBeUndefined();
          });

          it.fails(`unanchored-mark-rotated-molecule | first ${markName} | flip stage 4 | 0°`, () => {
            expect(record.flag).toBe("explicit");
          });
        } else {
          it(`the first ${markName} at ${angle}° is an explicit atom link`, () => {
            expect(record.flag).toBe("explicit");
          });
        }

        if (withFollow) {
          for (const [index, turn] of reportAngles.entries()) {
            it(`the accepted O link at (244, 202) keeps O charged through a ${turn === 0 ? "distant text commit" : `${turn}° turn with follow`}`, () => {
              const follow = views.follow![index]!;
              // The follow input keeps the flag of the first accepted tool result, whatever it is.
              expect(follow.startFlag).toStrictEqual(views.acceptedFlag);
              expect(follow.startOxygen).toStrictEqual({ formalCharge: -1, markCharge: -1, hydrogens: 0 });
              if (turn === 0) {
                const textFollow = record.textFollow!;
                expect(storedMarkView(textFollow.installed.document)).toStrictEqual(storedMarkView(textFollow.start));
                expect(views.installedFollowFlag).toStrictEqual(views.acceptedFlag);
                expect(textFollow.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
                expect(textsIn(textFollow.undo.after)).toStrictEqual([]);
                expect(textFollow.undo.historyAfter).toStrictEqual({ canUndo: "false", canRedo: "true" });
              } else {
                expect(follow.refusals).toStrictEqual([]);
              }
              expect(follow.rotation).toBe(turn);
              expect(pointDistance(follow.center, turnAbout(WIDE_SIGN, WIDE_PIVOT, turn))).toBeLessThan(1e-9);
              expect(follow.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
              expect([follow.oxygen, follow.carbon]).toStrictEqual([
                { formalCharge: -1, markCharge: -1, hydrogens: 0 }, { formalCharge: 0, markCharge: 0, hydrogens: 3 }
              ]);
              expect(follow.identity).toStrictEqual(smilesIdentity("C[O-]"));
              expect(follow.texts).toStrictEqual(turn === 0 ? ["note"] : []);
            });
          }
        }
      });
    }
  }
});

/**
 * The already turned wide C–O as an older file stored it: O −1 with markCharge −1, C neutral, the minus
 * at (244, 202) turned with the frame, a literal anchor to O and the association flag deliberately
 * omitted (or, for the control, an explicit live link in the identical frame).
 */
function rotatedOldFile(angle: ElectronMarkAngle, link: "omitted" | "explicit") {
  const center = turnAbout(WIDE_SIGN, WIDE_PIVOT, angle);
  const minus: ElectronMarkObject = {
    id: "m", type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0, style: {},
    markKind: "charge", charge: -1, anchor: { kind: "atom", objectId: "A", atomId: "o" },
    ...(link === "explicit" ? { atomAssociation: "explicit" as const } : {})
  };
  const document = documentWith([wideCarbonOxygen(angle, -1), minus], "Rotated old file");
  return { document, center, contents: workflow.createNativeSavePayload(document).contents };
}

const OLD_FILE_DISTANCES: Record<ElectronMarkAngle, { o: number; c: number }> = {
  0: { o: 4.472136, c: 84.023806 }, 37: { o: 28.724439, c: 79.087967 },
  90: { o: 60.827625, c: 58.137767 }, 180: { o: 84.023806, c: 4.472136 }
};
/**
 * The committed owner of the omitted-flag sign: its stored link O at every frame (the stored link wins on a
 * turned molecule). Used to pin non-explicit charge re-matching on turned molecules (rot-pin 2026-12-11):
 * no owner at 37° and 90°, C at 180°.
 */
const OLD_FILE_OWNER: Record<ElectronMarkAngle, { objectId: string; atomId: string } | undefined> = {
  0: { objectId: "A", atomId: "o" }, 37: { objectId: "A", atomId: "o" }, 90: { objectId: "A", atomId: "o" },
  180: { objectId: "A", atomId: "o" }
};

/**
 * Per-atom [formalCharge, markCharge] after the unrelated text commit in the rotated omitted-flag rows: the
 * stored values are the truth, so O keeps −1 (markCharge −1) and C stays neutral. Used to pin non-explicit
 * charge re-matching on turned molecules (rot-pin 2026-12-11): O and C neutral at 37° and 90°, the −1 on C at 180°.
 */
const OLD_FILE_CHARGES_AFTER_EDIT: Record<ElectronMarkAngle, { o: [number, number]; c: [number, number] } | undefined> = {
  0: undefined, 37: { o: [-1, -1], c: [0, 0] }, 90: { o: [-1, -1], c: [0, 0] }, 180: { o: [-1, -1], c: [0, 0] }
};

/**
 * What the unrelated text commit writes for the rotated omitted-flag rows: the committed owner (with map
 * membership) and the literal anchor reconciliation stores, the stored link to O. (Before rot-pin a free
 * mark got a point anchor at its own center and at 180° the anchor moved to C.) The sign itself is not moved.
 */
const oldFileAfterEdit = (angle: ElectronMarkAngle, center: Point) => {
  const owner = OLD_FILE_OWNER[angle];
  return { owner: { known: true, owner }, anchor: owner ? { kind: "atom", ...owner } : { kind: "point", point: center } };
};

/** The literal O link a rotated old file stores: the owner the stored charge identifies. */
const OLD_FILE_LINK = { objectId: "A", atomId: "o" };

/** The old file's host chemistry and its mark: committed owner (with map membership), literal anchor and center. */
function oldFileView(document: ChemDraftDocument) {
  const molecule = moleculeById(document, "A");
  const owners = workflow.committedElectronMarkAssignments(document.pages[0]!).anchorByMarkId;
  return {
    oxygen: atomChemistry(molecule, "o"), carbon: atomChemistry(molecule, "c"),
    identity: graphIdentity(molecule), marks: marksIn(document).map(mark => mark.id),
    owner: { known: owners.has("m"), owner: owners.get("m") },
    anchor: storedMarkFields(document, "m").anchor, center: markCenterOf(markById(document, "m"))
  };
}
type OldFileView = ReturnType<typeof oldFileView>;

describe.each(reportPlatforms)("unanchored-mark-rotated-molecule: the rotated old file after an unrelated text commit (%s)", platform => {
  useRealRdkit();
  for (const link of ["omitted", "explicit"] as const) {
    for (const angle of reportAngles) {
      describe(`${angle}° with the ${link === "omitted" ? "flag omitted" : "explicit live O link (control)"}`, () => {
        const file = rotatedOldFile(angle, link);
        const opened = casePath(platform, `old-file-${link}-${angle}`);
        const record: {
          installed?: AgentSnapshot; owner?: { known: boolean; owner: unknown }; distances?: { o: number; c: number };
          after?: ChemDraftDocument; history?: { canUndo: string | null; canRedo: string | null };
          installedView?: OldFileView; observed?: OldFileView; expected?: OldFileView;
        } = {};
        beforeAll(async () => {
          await withMountedWindow(platform, async app => {
            const installed = await app.openNativeEnvelope(file.contents, opened.path, opened.displayName);
            record.installed = installed;
            const owners = workflow.committedElectronMarkAssignments(installed.document.pages[0]!).anchorByMarkId;
            record.owner = { known: owners.has("m"), owner: owners.get("m") };
            const host = moleculeById(installed.document, "A");
            const center = markCenterOf(markById(installed.document, "m"));
            record.distances = { o: pointDistance(center, atomById(host, "o")), c: pointDistance(center, atomById(host, "c")) };
            await commitTextNote(app);
            record.after = app.document();
            record.history = app.history();
          });
        }, SETUP_TIMEOUT);
        beforeAll(() => {
          // Before and after the edit: chemistry, the committed owner, the literal anchor and the center.
          // The intended owner after the edit is the stored literal O link, at every frame.
          record.installedView = oldFileView(record.installed!.document);
          record.observed = oldFileView(record.after!);
          record.expected = { ...record.installedView, owner: { known: true, owner: OLD_FILE_LINK } };
        });

        it("opens after mount with O −1 (markCharge −1), C neutral and a literal O link at the stored center", () => {
          const host = moleculeById(record.installed!.document, "A");
          expect(host.rotation).toBe(angle);
          expect(atomById(host, "o")).toMatchObject({ formalCharge: -1, markCharge: -1 });
          expect([atomById(host, "c").formalCharge, atomById(host, "c").markCharge ?? 0]).toStrictEqual([0, 0]);
          const mark = storedMarkFields(record.installed!.document, "m");
          expect(mark.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
          expect(mark.atomAssociation).toStrictEqual(link === "explicit" ? "explicit" : undefined);
          expect(mark.hasAtomAssociation).toBe(link === "explicit");
          expect(Object.hasOwn(serializedNativeObject(file.contents, "m", "electron-mark"), "atomAssociation")).toBe(link === "explicit");
          expect([mark.markKind, mark.charge]).toStrictEqual(["charge", -1]);
          expect(pointDistance(markCenterOf(markById(record.installed!.document, "m")), file.center)).toBeLessThan(1e-9);
          const { oxygen, carbon, identity, marks, anchor, center } = record.installedView!;
          expect({ oxygen, carbon, identity, marks }).toStrictEqual({
            oxygen: { formalCharge: -1, markCharge: -1, hydrogens: 0 }, carbon: { formalCharge: 0, markCharge: 0, hydrogens: 3 },
            identity: smilesIdentity("C[O-]"), marks: ["m"]
          });
          expect(anchor).toStrictEqual({ kind: "atom", ...OLD_FILE_LINK });
          expect(pointDistance(center, file.center)).toBeLessThan(1e-9);
        });

        it("measures the stored center against raw O and raw C on the installed page", () => {
          expect(record.distances!.o).toBeCloseTo(OLD_FILE_DISTANCES[angle].o, 6);
          expect(record.distances!.c).toBeCloseTo(OLD_FILE_DISTANCES[angle].c, 6);
        });

        it("the unrelated text commit adds one editable text as one Undo step", () => {
          expect(textsIn(record.after!).map(text => text.text)).toStrictEqual(["note"]);
          expect(record.history).toStrictEqual({ canUndo: "true", canRedo: "false" });
        });

        if (link === "explicit") {
          it("the explicit live O link keeps O −1, C neutral and C[O-] through the text commit", () => {
            expect(record.owner).toStrictEqual({ known: true, owner: { objectId: "A", atomId: "o" } });
            expect(record.observed).toStrictEqual(record.expected);
          });
        } else if (angle === 0) {
          it("unturned: the committed owner is O and the text commit keeps O −1, C neutral and C[O-]", () => {
            expect(record.owner).toStrictEqual({ known: true, owner: OLD_FILE_OWNER[0] });
            expect(record.observed).toStrictEqual(record.expected);
          });
        } else {
          it("the unrelated text commit leaves the sign's center where the file stored it", () => {
            expect(record.observed!.center).toStrictEqual(record.installedView!.center);
          });

          // Used to pin non-explicit charge re-matching on turned molecules (rot-pin 2026-12-11); now the stored values.
          it("the text commit's per-atom charges follow the committed owner, the stored link O", () => {
            // Pinned apart from the ownership defect pin, so a charge-accounting change cannot hide behind it.
            const { oxygen, carbon } = record.observed!;
            expect({
              o: [oxygen.formalCharge, oxygen.markCharge], c: [carbon.formalCharge, carbon.markCharge]
            }).toStrictEqual(OLD_FILE_CHARGES_AFTER_EDIT[angle]);
          });

          // Used to pin non-explicit charge re-matching on turned molecules (rot-pin 2026-12-11); the stored link O wins.
          // The 180° rows keep their known-limit (1.3) label: a charge click near an atom at 180° is still open.
          const knownLimit = angle === 180 ? " | known limit (1.3)" : "";
          it(`cancel-normalizes-legacy-charge-marks | rotated old file committed owner | ${angle}° | stored link kept${knownLimit}`, () => {
            expect({ installed: record.owner, afterEdit: { owner: record.observed!.owner, anchor: record.observed!.anchor } })
              .toStrictEqual({ installed: { known: true, owner: OLD_FILE_OWNER[angle] }, afterEdit: oldFileAfterEdit(angle, record.installedView!.center) });
          });

          // Used to be the expected failure of the 1.3 known limit (non-explicit charge re-matching on turned molecules,
          // rot-pin 2026-12-11): the text commit keeps O −1, C neutral, C[O-] and the stored O link.
          it(`cancel-normalizes-legacy-charge-marks | unanchored-mark-rotated-molecule old file text commit | ${angle}° | keeps the stored O link${knownLimit}`, () => {
            expect(record.observed).toStrictEqual(record.expected);
          });
        }
      });
    }
  }
});
