// @vitest-environment jsdom
// C-00 hands-on smoke, step 2 (macOS, release/1.2.4): draw a bond, a benzene ring fused to it, an OMe
// label typed over an atom and a + charge on a hovered atom; Undo four times, Redo four times. Each
// was one step, but a new bond and a fused ring reported the generic "Undid last document change" /
// "Redid document change", and a bond drawn after the charge reported "Undid Add Charge": a drag's
// press-time preview frame inherited the present entry's label, and the unlabeled commit of that frame
// took it as its own. Real pointer and key events through MainWindow, on both shortcut platforms.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { MainWindow } from "./MainWindow";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule,
  insertNativeSingleBondMolecule, selectDocumentObjects } from "./documentWorkflow";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { KEYBINDING_STORAGE_KEY } from "./keybindingSettings";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { dropMark, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

type Point = { x: number; y: number };
const PLUS = { key: "+", code: "Equal", shiftKey: true };

beforeAll(async () => {
  await ensureOclResources();
  // Spin 3D loads RDKit through the bare package; Copy As through its identifiers entry point.
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

describe.each([{ platform: "macos" }, { platform: "windows" }] as const)("C-00 step 2 undo labels on $platform", ({ platform }) => {
  let container: HTMLDivElement, root: Root;
  // The pointers the page and each pointer's target report as still captured (none unless a case says so).
  const heldCaptures = new Set<number>();
  beforeEach(() => {
    heldCaptures.clear();
    const storage = new MemoryStorage();
    storage.setItem(KEYBINDING_STORAGE_KEY, JSON.stringify({ scheme: "chemdraw" }));
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
  function stubGeometry() {
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => rect;
  }
  async function mount(document: ChemDraftDocument = createPhase4Document("C-00 undo labels")) {
    await act(async () => root.render(createElement(MainWindow, { initialDocument: document,
      initialActiveToolCommandId: "tool.bond", initialPaletteMode: "hidden", nativePalette: true,
      initialRulersVisible: false, initialCrosshairsVisible: false, shortcutPlatform: platform })));
    stubGeometry();
  }
  const agent = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const snapshot = () => agent().document;
  const status = () => container.querySelector("[data-status-message]")?.textContent;
  const molecules = () => snapshot().pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
  const page = () => container.querySelector<HTMLElement>(".page")!;
  const visual = (objectId: string) => container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`)!;
  const canvas = () => container.querySelector<HTMLElement>(".canvas-region")!;
  /** Page coordinates of an atom, through its owner's transform. */
  const atomPoint = (molecule: MoleculeObject, atomId: string): Point =>
    transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === atomId)!);

  async function pointer(type: string, point: Point, target: Element = page(), pointerId = 7) {
    for (const element of [target, page()] as Array<Element & Partial<HTMLElement>>) {
      element.setPointerCapture = () => {};
      element.releasePointerCapture = () => {};
      element.hasPointerCapture = (id: number) => heldCaptures.has(id);
    }
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
      buttons: type === "pointerdown" ? 1 : 0, clientX: point.x, clientY: point.y });
    Object.defineProperties(event, { pointerId: { value: pointerId }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
    await act(async () => { target.dispatchEvent(event); });
    stubGeometry();
  }
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
    stubGeometry();
  }
  const key = (type: string, init: KeyboardEventInit, target: EventTarget) =>
    target.dispatchEvent(new KeyboardEvent(type, { ...init, bubbles: true, cancelable: true }));
  /** What a real keyboard sends to the focused canvas: Shift first when the character needs it. */
  async function press(init: KeyboardEventInit) {
    canvas().focus();
    if (init.shiftKey) await act(async () => key("keydown", { key: "Shift", code: "ShiftLeft", shiftKey: true }, canvas()));
    await act(async () => { key("keydown", init, canvas()); key("keyup", init, canvas()); });
    if (init.shiftKey) await act(async () => key("keyup", { key: "Shift", code: "ShiftLeft" }, canvas()));
  }
  const editor = () => container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
  async function typeIntoEditor(text: string) {
    for (const character of text) {
      const target = editor()!;
      const event = new KeyboardEvent("keydown", { key: character, bubbles: true, cancelable: true });
      await act(async () => { target.dispatchEvent(event); });
      if (event.defaultPrevented) continue;
      const value = target.value + character;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(target, value);
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.setSelectionRange(value.length, value.length);
      });
    }
  }
  /** The drawing's chemistry alone (no geometry): a resize must leave exactly this unchanged. */
  const chemistry = () => snapshot().pages[0].objects.map(object => object.type === "molecule"
    ? { type: object.type, atoms: object.atoms.map(atom => [atom.element, atom.formalCharge ?? 0]),
      bonds: object.bonds.map(bond => [bond.fromAtomId, bond.toAtomId, bond.order]) }
    : { type: object.type });
  /** The complete page objects, geometry and all: one history step must restore exactly these. */
  const objects = () => snapshot().pages[0].objects;

  /** Free ring atoms (two ring neighbours, nothing else) of the fused molecule. */
  function freeRingAtoms(molecule: MoleculeObject): string[] {
    const degree = new Map<string, number>();
    for (const bond of molecule.bonds) for (const id of [bond.fromAtomId, bond.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
    return molecule.atoms.filter(atom => atom.element === "C" && degree.get(atom.id) === 2).map(atom => atom.id);
  }

  it("names every step's own action on Undo and on Redo, one history step each", async () => {
    await mount();
    const steps: Array<{ label: string; before: unknown; after: unknown }> = [];
    const record = async (label: string, action: () => Promise<void>) => {
      const before = objects();
      await action();
      const after = objects();
      expect(after, `${label} changed the drawing`).not.toEqual(before);
      steps.push({ label, before, after });
    };

    // 1. A bond, click-dragged on the empty page with the Bond tool.
    await record("Add Bond", async () => {
      await pointer("pointerdown", { x: 300, y: 300 });
      await pointer("pointermove", { x: 340, y: 300 });
      await pointer("pointerup", { x: 340, y: 300 });
      expect(molecules()).toHaveLength(1);
      expect(molecules()[0]!.bonds).toHaveLength(1);
    });

    // 2. A benzene ring fused onto that bond.
    await record("Fuse Ring", async () => {
      await command("tool.benzene");
      const molecule = molecules()[0]!;
      const bond = molecule.bonds[0]!;
      const from = atomPoint(molecule, bond.fromAtomId), to = atomPoint(molecule, bond.toAtomId);
      const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      await pointer("pointermove", midpoint);
      await pointer("pointerdown", midpoint);
      await pointer("pointerup", midpoint);
      expect(molecules()).toHaveLength(1);
      expect(molecules()[0]!.atoms).toHaveLength(6);
      expect(molecules()[0]!.bonds).toHaveLength(6);
    });

    // 3. OMe typed over a ring atom (Atom Label tool) and committed with Return.
    await record("Add OMe substituent", async () => {
      await command("tool.atom");
      const molecule = molecules()[0]!;
      const atomId = freeRingAtoms(molecule)[0]!;
      const point = atomPoint(molecule, atomId);
      await pointer("pointermove", point);
      await pointer("pointerdown", point, visual(molecule.id));
      await pointer("pointerup", point, visual(molecule.id));
      expect(editor()).not.toBeNull();
      await typeIntoEditor("OMe");
      expect(editor()?.value).toBe("OMe");
      await act(async () => { key("keydown", { key: "Enter", code: "Enter" }, editor()!); });
      expect(editor()).toBeNull();
      expect(molecules()[0]!.atoms.filter(atom => atom.element === "OMe")).toHaveLength(1);
    });

    // 4. A + charge on a hovered ring atom.
    await record("Add Charge", async () => {
      await command("tool.select");
      const molecule = molecules()[0]!;
      const atomId = freeRingAtoms(molecule).at(-1)!;
      await pointer("pointermove", atomPoint(molecule, atomId), visual(molecule.id));
      expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", atomId });
      await press(PLUS);
      expect(molecules()[0]!.atoms.find(atom => atom.id === atomId)!.formalCharge).toBe(1);
    });

    // 5. A bond placed by a plain click on the empty page, right after the charge: the press-time
    //    preview frame is the very document committed, so this is where "Add Charge" leaked.
    await record("Add Bond", async () => {
      await command("tool.bond");
      await pointer("pointermove", { x: 560, y: 470 });
      await pointer("pointerdown", { x: 560, y: 470 });
      await pointer("pointerup", { x: 560, y: 470 });
      expect(molecules()).toHaveLength(2);
    });

    // 6. A bond click-dragged on the empty page.
    await record("Add Bond", async () => {
      await pointer("pointerdown", { x: 560, y: 120 });
      await pointer("pointermove", { x: 600, y: 120 });
      await pointer("pointerup", { x: 600, y: 120 });
      expect(molecules()).toHaveLength(3);
    });

    // 7. A bond sprouted by clicking an atom of the newest bond.
    await record("Add Bond", async () => {
      const molecule = molecules()[2]!;
      const point = atomPoint(molecule, molecule.atoms[1]!.id);
      await pointer("pointermove", point, visual(molecule.id));
      await pointer("pointerdown", point, visual(molecule.id));
      await pointer("pointerup", point, visual(molecule.id));
      expect(molecules()[2]!.bonds).toHaveLength(2);
    });

    // 8. A second + charge, on a hovered atom of the sprouted chain.
    await record("Add Charge", async () => {
      await command("tool.select");
      const molecule = molecules()[2]!;
      const atomId = molecule.atoms.at(-1)!.id;
      await pointer("pointermove", atomPoint(molecule, atomId), visual(molecule.id));
      expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", atomId });
      await press(PLUS);
      expect(molecules()[2]!.atoms.find(atom => atom.id === atomId)!.formalCharge).toBe(1);
    });

    // 9. An s orbital placed by a click right after that charge: an action with no label of its own
    //    must still never take the label of the entry before it.
    await record("orbital", async () => {
      await command("tool.sOrbital");
      await pointer("pointermove", { x: 150, y: 500 });
      await pointer("pointerdown", { x: 150, y: 500 });
      await pointer("pointerup", { x: 150, y: 500 });
    });

    const labelFor = (step: (typeof steps)[number], direction: "undo" | "redo") => step.label === "orbital"
      ? direction === "undo" ? "Undid last document change" : "Redid document change"
      : `${direction === "undo" ? "Undid" : "Redid"} ${step.label}`;

    for (const step of [...steps].reverse()) {
      await command("edit.undo");
      expect.soft(status()).toBe(labelFor(step, "undo"));
      expect(objects()).toEqual(step.before);
    }
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    for (const step of steps) {
      await command("edit.redo");
      expect.soft(status()).toBe(labelFor(step, "redo"));
      expect(objects()).toEqual(step.after);
    }
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
  });

  // The same smoke pass: resizing a selected molecule by a corner handle reported the generic label.
  it("names a molecule resize on Undo and on Redo, one history step each", async () => {
    const inserted = insertNativeSingleBondMolecule(createPhase4Document("C-00 resize"), { x: 300, y: 300 });
    await mount(selectDocumentObjects(inserted, inserted.pages[0].id, [inserted.pages[0].objects[0]!.id]));
    await command("tool.select");
    const before = chemistry();
    const beforeGeometry = molecules()[0]!.atoms.map(atom => atomPoint(molecules()[0]!, atom.id));
    const handle = container.querySelector<HTMLElement>('[data-object-resize-corner="bottom-right"]')!;
    expect(handle).not.toBeNull();
    await pointer("pointerdown", { x: 360, y: 340 }, handle);
    expect(status()).toBe("Resize selected molecule");
    await pointer("pointermove", { x: 400, y: 370 });
    await pointer("pointerup", { x: 400, y: 370 });
    const resizedGeometry = molecules()[0]!.atoms.map(atom => atomPoint(molecules()[0]!, atom.id));
    expect(resizedGeometry).not.toEqual(beforeGeometry);
    expect(chemistry()).toEqual(before);

    await command("edit.undo");
    expect(status()).toBe("Undid Resize molecule");
    expect(molecules()[0]!.atoms.map(atom => atomPoint(molecules()[0]!, atom.id))).toEqual(beforeGeometry);
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    await command("edit.redo");
    expect(status()).toBe("Redid Resize molecule");
    expect(molecules()[0]!.atoms.map(atom => atomPoint(molecules()[0]!, atom.id))).toEqual(resizedGeometry);
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
  });

  // The same smoke pass: Spin 3D's flatten (a press off the molecule) reported the generic label.
  it("names a Spin 3D flatten on Undo and on Redo, one history step each", async () => {
    const drawn = insertNativeMolfileMolecule(createPhase4Document("C-00 flatten"), { x: 300, y: 300 },
      depictSmiles2D(String.raw`C/C=C\C`, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
    const molecule = getSelectedMolecule(drawn)!;
    const modeled = attachSpin3dModelFromConformer(drawn, molecule.id, {
      coords3d: Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0), orientation: quatFromAxisAngle([1, 0, 0], 0) });
    await mount(modeled);
    await command("tool.select");
    const before = snapshot().pages[0].objects;
    await command("structure.spin3d");
    const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    overlay()!.getBoundingClientRect = () => rect;
    await pointer("pointerdown", { x: 20, y: 20 }, overlay()!);
    expect(status()).toContain("Flattened");
    expect(overlay()).toBeNull();
    const after = snapshot().pages[0].objects;
    expect(after).not.toEqual(before);

    await command("edit.undo");
    expect(status()).toBe("Undid Flatten Spin 3D");
    expect(snapshot().pages[0].objects).toEqual(before);
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    await command("edit.redo");
    expect(status()).toBe("Redid Flatten Spin 3D");
    expect(snapshot().pages[0].objects).toEqual(after);
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
  });

  /** A + charge on the first atom of a bond inserted at (300, 300), through a hovered key press. */
  async function chargeFirstAtom() {
    await command("tool.select");
    const molecule = molecules()[0]!;
    const atomId = molecule.atoms[0]!.id;
    await pointer("pointermove", atomPoint(molecule, atomId), visual(molecule.id));
    expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", atomId });
    await press(PLUS);
    expect(molecules()[0]!.atoms.find(atom => atom.id === atomId)!.formalCharge).toBe(1);
  }

  // Review of the C-00 fix, round 2: Undo or Redo pressed while a pointer gesture was still held
  // moved history under the gesture, and the release then committed on top of it (a held bond's Redo
  // rewrote a committed legacy charge; an atom-started bond sprouted after its Undo and cleared the
  // redo stack; a fresh drawing's held bond lost its preview and still committed). While any drag is
  // held, Undo and Redo, from the menu and from the shortcut, now do nothing but say so; the release
  // then commits exactly the gesture.
  const BLOCKED = "Finish or cancel the current drag first";
  const undoShortcut: KeyboardEventInit = { key: "z", code: "KeyZ", metaKey: platform === "macos", ctrlKey: platform === "windows" };
  const redoShortcut: KeyboardEventInit = platform === "macos"
    ? { key: "z", code: "KeyZ", metaKey: true, shiftKey: true }
    : { key: "y", code: "KeyY", ctrlKey: true };
  /** The platform's Undo or Redo keys on the focused canvas; true when the app claimed the key. */
  async function shortcut(init: KeyboardEventInit) {
    canvas().focus();
    let claimed = false;
    await act(async () => { claimed = !key("keydown", init, canvas()); key("keyup", init, canvas()); });
    stubGeometry();
    return claimed;
  }
  /**
   * Undo and Redo, by shortcut and then by menu command, during the held gesture: nothing moves. The
   * shortcut registry binds a direction only while it has an entry (the desktop menu delivers the
   * rest as the menu command), so `entries` says which shortcut the app must claim, and block.
   */
  async function expectHistoryBlocked(entries: { undo: boolean; redo: boolean }) {
    const held = snapshot();
    const preview = page().innerHTML;
    expect(status()).not.toBe(BLOCKED);
    const check = (name: string) => {
      expect(snapshot(), name).toEqual(held);
      expect(page().innerHTML, `${name} left the gesture's preview`).toBe(preview);
    };
    for (const direction of ["undo", "redo"] as const) {
      const before = status();
      expect(await shortcut(direction === "undo" ? undoShortcut : redoShortcut), `shortcut ${direction} claimed`)
        .toBe(entries[direction]);
      expect(status(), `shortcut ${direction}`).toBe(entries[direction] ? BLOCKED : before);
      check(`shortcut ${direction}`);
    }
    for (const direction of ["undo", "redo"] as const) {
      await command(`edit.${direction}`);
      expect(status(), `menu ${direction}`).toBe(BLOCKED);
      check(`menu ${direction}`);
    }
  }
  /** Undo then Redo through the whole history, checking each label and each restored drawing. */
  async function expectHistory(steps: Array<{ label: string; before: unknown; after: unknown }>) {
    for (const step of [...steps].reverse()) {
      await command("edit.undo");
      expect(status()).toBe(`Undid ${step.label}`);
      expect(objects()).toEqual(step.before);
    }
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    for (const step of steps) {
      await command("edit.redo");
      expect(status()).toBe(`Redid ${step.label}`);
      expect(objects()).toEqual(step.after);
    }
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
  }

  it("(a) Redo during a held bond changes nothing; a distant legacy atom-anchored charge stays as committed", async () => {
    // An older file: the + is stored on N by an atom anchor but sits far from it (never normalized).
    const fixture = electronMarkDropFixture();
    const mark = dropMark(fixture.document);
    const legacy = applyPatch(fixture.document, { op: "updateObject", objectId: mark.id, changes: { x: 591, y: 491 } },
      { now: phase4Timestamp });
    expect(dropMark(legacy).anchor).toMatchObject({ kind: "atom" });
    await mount(legacy);
    const start = objects();
    const legacyMark = () => objects().find(object => object.id === mark.id);
    const startMark = legacyMark();

    await pointer("pointermove", { x: 300, y: 450 });
    await pointer("pointerdown", { x: 300, y: 450 });
    await pointer("pointermove", { x: 340, y: 450 });
    await pointer("pointerup", { x: 340, y: 450 });
    expect(molecules()).toHaveLength(2);
    await command("edit.undo");
    expect(status()).toBe("Undid Add Bond");
    expect(objects()).toEqual(start);

    await pointer("pointermove", { x: 300, y: 120 });
    await pointer("pointerdown", { x: 300, y: 120 });
    await pointer("pointermove", { x: 340, y: 120 });
    await expectHistoryBlocked({ undo: false, redo: true });
    await pointer("pointerup", { x: 340, y: 120 });
    const after = objects();
    expect(molecules()).toHaveLength(2);
    expect(after.slice(0, start.length)).toEqual(start);
    expect(legacyMark()).toEqual(startMark);

    await expectHistory([{ label: "Add Bond", before: start, after }]);
    expect(legacyMark()).toEqual(startMark);
  });

  it("(b) Undo during a held Bond press on an atom changes nothing; the release sprouts exactly one bond", async () => {
    await mount(insertNativeSingleBondMolecule(createPhase4Document("C-00 held atom bond"), { x: 300, y: 300 }));
    const beforeCharge = objects();
    await chargeFirstAtom();
    const afterCharge = objects();
    await command("tool.bond");
    const molecule = molecules()[0]!;
    const point = atomPoint(molecule, molecule.atoms[1]!.id);
    await pointer("pointermove", point, visual(molecule.id));
    await pointer("pointerdown", point, visual(molecule.id));
    await expectHistoryBlocked({ undo: true, redo: false });
    await pointer("pointerup", point, visual(molecule.id));
    expect(molecules()).toHaveLength(1);
    expect(molecules()[0]!.bonds).toHaveLength(2);
    expect(molecules()[0]!.atoms[0]!.formalCharge).toBe(1);
    const sprouted = objects();

    await expectHistory([
      { label: "Add Charge", before: beforeCharge, after: afterCharge },
      { label: "Add Bond", before: afterCharge, after: sprouted }
    ]);
  });

  it.each([{ moved: false }, { moved: true }])("(c) a held bond on a fresh drawing keeps its preview and commits on release (moved: $moved)",
    async ({ moved }) => {
      await mount();
      await pointer("pointermove", { x: 300, y: 300 });
      await pointer("pointerdown", { x: 300, y: 300 });
      if (moved) await pointer("pointermove", { x: 340, y: 300 });
      await expectHistoryBlocked({ undo: false, redo: false });
      await pointer("pointerup", { x: moved ? 340 : 300, y: 300 });
      expect(molecules()).toHaveLength(1);
      expect(molecules()[0]!.bonds).toHaveLength(1);
      await expectHistory([{ label: "Add Bond", before: [], after: objects() }]);
    });

  it("Undo and Redo work again, by menu and by shortcut, as soon as the drag ends", async () => {
    await mount();
    await pointer("pointermove", { x: 300, y: 300 });
    await pointer("pointerdown", { x: 300, y: 300 });
    await pointer("pointermove", { x: 340, y: 300 });
    await command("edit.undo");
    expect(status()).toBe(BLOCKED);
    await pointer("pointerup", { x: 340, y: 300 });
    const first = objects();
    expect(molecules()).toHaveLength(1);

    await shortcut(undoShortcut);
    expect(status()).toBe("Undid Add Bond");
    expect(objects()).toEqual([]);
    await shortcut(redoShortcut);
    expect(status()).toBe("Redid Add Bond");
    expect(objects()).toEqual(first);

    await pointer("pointermove", { x: 300, y: 450 });
    await pointer("pointerdown", { x: 300, y: 450 });
    await pointer("pointermove", { x: 340, y: 450 });
    await pointer("pointerup", { x: 340, y: 450 });
    const second = objects();
    expect(molecules()).toHaveLength(2);
    await command("edit.undo");
    expect(status()).toBe("Undid Add Bond");
    expect(objects()).toEqual(first);
    await command("edit.redo");
    expect(status()).toBe("Redid Add Bond");
    expect(objects()).toEqual(second);
  });

  // Something outside the app (an app switch while the button is held) can take the pointer away, so
  // that no release ever reaches the drag. The drag then ends as its own cancel ends it, with no Undo
  // step, and Undo and Redo work again (Q:undo-guard-stale-ref-after-capture-loss).
  it("lost capture (a): a Tape Measure drag ends as its cancel, and Undo and Redo then work", async () => {
    await mount();
    await pointer("pointermove", { x: 300, y: 300 });
    await pointer("pointerdown", { x: 300, y: 300 });
    await pointer("pointermove", { x: 340, y: 300 });
    await pointer("pointerup", { x: 340, y: 300 });
    const bond = objects();
    expect(molecules()).toHaveLength(1);
    await command("tool.art.measure");
    expect(agent().activeToolCommandId).toBe("tool.art.measure");
    await pointer("pointerdown", { x: 200, y: 500 });
    await pointer("pointermove", { x: 320, y: 500 });
    expect(container.querySelector(".tape-measure-overlay")).not.toBeNull();

    await pointer("lostpointercapture", { x: 320, y: 500 });
    expect(container.querySelector(".tape-measure-overlay")).toBeNull();
    expect(status()).toBe("Measurement canceled");
    expect(objects()).toEqual(bond);
    expect(agent().activeToolCommandId).toBe("tool.art.measure");

    expect(await shortcut(undoShortcut)).toBe(true);
    expect(status()).toBe("Undid Add Bond");
    expect(objects()).toEqual([]);
    expect(await shortcut(redoShortcut)).toBe(true);
    expect(status()).toBe("Redid Add Bond");
    expect(objects()).toEqual(bond);

    await pointer("pointerup", { x: 320, y: 500 });
    expect(container.querySelector(".tape-measure-overlay")).toBeNull();
    expect(objects()).toEqual(bond);
    await expectHistory([{ label: "Add Bond", before: [], after: bond }]);
  });

  it("lost capture (g): a held Bond press on an atom ends as Escape ends it; the release sprouts nothing", async () => {
    await mount(insertNativeSingleBondMolecule(createPhase4Document("C-00 lost atom bond"), { x: 300, y: 300 }));
    const beforeCharge = objects();
    await chargeFirstAtom();
    const afterCharge = objects();
    await command("tool.bond");
    const molecule = molecules()[0]!;
    const point = atomPoint(molecule, molecule.atoms[1]!.id);
    await pointer("pointermove", point, visual(molecule.id));
    await pointer("pointerdown", point, visual(molecule.id));

    await pointer("lostpointercapture", point, visual(molecule.id));
    expect(status()).toBe("Bond canceled");
    expect(objects()).toEqual(afterCharge);
    expect(await shortcut(undoShortcut)).toBe(true);
    expect(status()).toBe("Undid Add Charge");
    expect(objects()).toEqual(beforeCharge);
    expect(await shortcut(redoShortcut)).toBe(true);
    expect(status()).toBe("Redid Add Charge");
    expect(objects()).toEqual(afterCharge);

    await pointer("pointerup", point, visual(molecule.id));
    expect(objects()).toEqual(afterCharge);
    await expectHistory([{ label: "Add Charge", before: beforeCharge, after: afterCharge }]);
  });

  /** A bond placement on an empty drawing, pressed and dragged but not released (pointer 7). */
  async function holdPlacement() {
    await mount();
    await pointer("pointermove", { x: 300, y: 300 });
    await pointer("pointerdown", { x: 300, y: 300 });
    await pointer("pointermove", { x: 340, y: 300 });
    expect(molecules()).toHaveLength(1);
  }
  async function expectEmptyHistory() {
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
  }

  it("lost capture (i): a held placement is abandoned with no Undo step, and its late release places nothing", async () => {
    await holdPlacement();
    await pointer("lostpointercapture", { x: 340, y: 300 });
    expect(objects()).toEqual([]);
    await expectEmptyHistory();

    await pointer("pointermove", { x: 360, y: 300 });
    await pointer("pointerup", { x: 360, y: 300 });
    expect(objects()).toEqual([]);
    await expectEmptyHistory();
  });

  it("lost capture (k2): a loss after the release changes nothing; the bond stays committed once", async () => {
    await holdPlacement();
    await pointer("pointerup", { x: 340, y: 300 });
    const drawn = objects();
    expect(molecules()).toHaveLength(1);
    const after = status();
    await pointer("lostpointercapture", { x: 340, y: 300 });
    expect(status()).toBe(after);
    expect(objects()).toEqual(drawn);
    await expectHistory([{ label: "Add Bond", before: [], after: drawn }]);
  });

  it("lost capture (k3): a loss after a pointercancel changes nothing", async () => {
    await holdPlacement();
    await pointer("pointercancel", { x: 340, y: 300 });
    expect(objects()).toEqual([]);
    const after = status();
    await pointer("lostpointercapture", { x: 340, y: 300 });
    expect(status()).toBe(after);
    expect(objects()).toEqual([]);
    await expectEmptyHistory();
  });

  it("lost capture (k4): the next press of the same pointer draws one bond, not the abandoned placement", async () => {
    await holdPlacement();
    await pointer("lostpointercapture", { x: 340, y: 300 });

    await pointer("pointermove", { x: 300, y: 450 });
    await pointer("pointerdown", { x: 300, y: 450 });
    await pointer("pointermove", { x: 340, y: 450 });
    await pointer("pointerup", { x: 340, y: 450 });
    expect(molecules()).toHaveLength(1);
    await expectHistory([{ label: "Add Bond", before: [], after: objects() }]);
  });

  it("lost capture (k5): a lostpointercapture without a pointer id changes nothing and throws nothing", async () => {
    const errors: unknown[] = [];
    const record = (event: ErrorEvent) => { errors.push(event.error ?? event.message); };
    window.addEventListener("error", record);
    try {
      await holdPlacement();
      await act(async () => { canvas().dispatchEvent(new Event("lostpointercapture", { bubbles: true })); });
      expect(errors).toEqual([]);
      expect(molecules()).toHaveLength(1);
      await command("edit.undo");
      expect(status()).toBe(BLOCKED);
      await pointer("pointerup", { x: 340, y: 300 });
      expect(molecules()).toHaveLength(1);
      await expectHistory([{ label: "Add Bond", before: [], after: objects() }]);
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener("error", record);
    }
  });

  // Review of the capture-loss fix: a Bond placement held on one pointer and a Pencil stroke started on
  // another used to be held at once (the stroke's start document holding the placement's preview bond), and
  // this row pinned that a loss then did nothing. Under the one-pointer-gesture rule (owner ruling 2026-12-12,
  // R-HD-03a round 4) the Pencil press is refused while the placement previews, so two gestures are never held:
  // the refused pointer holds nothing, and the placement's own loss abandons it with no Undo step.
  it("lost capture (m): a second pointer's press is refused while a placement previews; each loss ends only its own", async () => {
    await holdPlacement();
    // The placement's pointer still holds its capture.
    heldCaptures.add(7);
    const placed = objects();
    await command("tool.art.pencil");
    await pointer("pointerdown", { x: 150, y: 500 }, page(), 8);
    expect(status()).toBe(BLOCKED);
    await pointer("pointermove", { x: 200, y: 520 }, page(), 8);
    await pointer("pointermove", { x: 260, y: 540 }, page(), 8);
    expect(objects()).toEqual(placed);
    expect(molecules()).toHaveLength(1);

    await pointer("lostpointercapture", { x: 260, y: 540 }, page(), 8);
    expect(objects(), "the refused pointer holds nothing to end").toEqual(placed);
    await command("edit.undo");
    expect(status()).toBe(BLOCKED);
    heldCaptures.delete(7);
    await pointer("lostpointercapture", { x: 340, y: 300 }, page(), 7);
    expect(objects(), "the placement's loss abandons it").toEqual([]);

    await pointer("pointerup", { x: 340, y: 300 }, page(), 7);
    await pointer("pointerup", { x: 260, y: 540 }, page(), 8);
    expect(objects()).toEqual([]);
    await expectEmptyHistory();
  });

  // Review of the C-00 fix: a ring placed on a chain atom was labelled "Add Spiro Ring" although it
  // shares its atom with no other ring. The label names what was built: attached on a chain atom,
  // spiro only on an atom that already sat on a ring.
  it("names a ring on a chain atom Attach Ring and one on a ring atom Add Spiro Ring", async () => {
    await mount(insertNativeSingleBondMolecule(createPhase4Document("C-00 attach"), { x: 300, y: 300 }));
    const placeOnAtom = async (atomId: string) => {
      const molecule = molecules()[0]!;
      const point = atomPoint(molecule, atomId);
      await pointer("pointermove", point, visual(molecule.id));
      await pointer("pointerdown", point, visual(molecule.id));
      await pointer("pointerup", point, visual(molecule.id));
    };
    const start = objects();
    await command("tool.cyclohexane");
    const terminal = molecules()[0]!.atoms.at(-1)!.id;
    await placeOnAtom(terminal);
    expect(molecules()).toHaveLength(1);
    expect(molecules()[0]!.atoms).toHaveLength(7);
    expect(molecules()[0]!.bonds).toHaveLength(7);
    const attached = objects();

    // An atom the attached ring added: it sits on a ring, so a second ring there is spiro.
    const startAtomIds = new Set(start.flatMap(object => object.type === "molecule" ? object.atoms.map(atom => atom.id) : []));
    await placeOnAtom(molecules()[0]!.atoms.find(atom => !startAtomIds.has(atom.id))!.id);
    expect(molecules()[0]!.atoms).toHaveLength(12);
    expect(molecules()[0]!.bonds).toHaveLength(13);
    const spiro = objects();

    await command("edit.undo");
    expect(status()).toBe("Undid Add Spiro Ring");
    expect(objects()).toEqual(attached);
    await command("edit.undo");
    expect(status()).toBe("Undid Attach Ring");
    expect(objects()).toEqual(start);
    await command("edit.redo");
    expect(status()).toBe("Redid Attach Ring");
    expect(objects()).toEqual(attached);
    await command("edit.redo");
    expect(status()).toBe("Redid Add Spiro Ring");
    expect(objects()).toEqual(spiro);
  });
});
