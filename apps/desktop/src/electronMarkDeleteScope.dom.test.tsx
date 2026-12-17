// @vitest-environment jsdom
// delete-leaves-charge-mark (lane M): the six live delete commits of MainWindow other than Cut — the
// four Delete branches (hovered arrow, selected parts, selected objects, hovered atom or bond), the
// eraser click and the eraser sweep — are checked under their own scope (`deleteCommitChemistry`)
// before they commit. These drive real gestures through the mounted window on macOS and Windows:
// a delete that removes a mark, or a mark with its atom, is accepted and leaves every other molecule
// as it was; a delete whose builder would also change a molecule it did not touch is refused with the
// guard's sentence, leaving the document, history and selection as they were.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyPatch, applyPatches, createEmptyDocument, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject,
  type MoleculeAtom, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import { MainWindow } from "./MainWindow";
import * as workflow from "./documentWorkflow";
import * as regionSelection from "./documentWindow/selection/regionSelection";
import { chemistryEditRefusalText } from "./electronMarkDeleteScope";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// The delete builders, wrapped so a case can make one return a wrong result.
vi.mock("./documentWorkflow", async original => {
  const actual = await original<typeof import("./documentWorkflow")>();
  return {
    ...actual,
    deleteSelectedDocumentObjects: vi.fn(actual.deleteSelectedDocumentObjects),
    applyNativeMoleculeDeleteTarget: vi.fn(actual.applyNativeMoleculeDeleteTarget),
    applyNativeMoleculePartDeleteTargets: vi.fn(actual.applyNativeMoleculePartDeleteTargets),
    normalizeCommittedDocument: vi.fn(actual.normalizeCommittedDocument)
  };
});
vi.mock("./documentWindow/selection/regionSelection", async original => {
  const actual = await original<typeof import("./documentWindow/selection/regionSelection")>();
  return { ...actual, applyEraserSweep: vi.fn(actual.applyEraserSweep) };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

type Point = { x: number; y: number };
const now = "2026-12-10T00:00:00.000Z";

function molecule(id: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return {
    id, type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    rotation: 0, style: {}, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), atoms: [...atoms], bonds: [...bonds], superatoms: [], rGroups: []
  };
}

const PLUS_CENTER: Point = { x: 214, y: 190 };
// N+ (A) with its + explicitly on N, an ethane (B) right beside it — the + is nearer to B's b0 than
// to N, so a + left behind by a delete would charge B at the next save — a propane (P) and a text.
const A = molecule("A", [{ id: "n", element: "N", x: 200, y: 200, formalCharge: 1, markCharge: 1 }], []);
const B = molecule("B", [
  { id: "b0", element: "C", x: 226, y: 200, formalCharge: 0 }, { id: "b1", element: "C", x: 248, y: 200, formalCharge: 0 }
], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }]);
const P = molecule("P", [
  { id: "p0", element: "C", x: 300, y: 400, formalCharge: 0 }, { id: "p1", element: "C", x: 325, y: 400, formalCharge: 0 },
  { id: "p2", element: "C", x: 350, y: 400, formalCharge: 0 }
], [
  { id: "p01", fromAtomId: "p0", toAtomId: "p1", order: "single" }, { id: "p12", fromAtomId: "p1", toAtomId: "p2", order: "single" }
]);
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1, atomAssociation: "explicit",
  anchor: { kind: "atom", objectId: "A", atomId: "n" }, x: PLUS_CENTER.x - 6, y: PLUS_CENTER.y - 6,
  width: 12, height: 12, rotation: 0, style: {}
};
const T: DocumentObject = {
  id: "T", type: "text", text: "Note", spans: [], x: 600, y: 100, width: 60, height: 20, rotation: 0, style: {}
};
const ARROW_Y = { hovered: 520, selected: 570 };

/** The drawing, committed as a save would leave it; `selected` are the selected object ids. */
function drawing(selected: readonly string[] = [], options: { arrows?: boolean; group?: boolean } = {}) {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  let document = actual.workflow.normalizeCommittedDocument(applyPatches(empty,
    [A, B, P, plus, T, ...(options.group ? [{
      id: "G", type: "group", childObjectIds: ["plus", "T"], x: 0, y: 0, width: 0, height: 0, rotation: 0, style: {}
    } as DocumentObject] : [])].map(object => ({ op: "addObject", pageId, object }) as const), { now }));
  let arrows: { hovered: string; selected: string } | undefined;
  if (options.arrows) {
    document = actual.workflow.applyNativeArtLineToolAtPoint(document, { x: 420, y: ARROW_Y.hovered }, { x: 580, y: ARROW_Y.hovered }, "tool.art.reactionArrow");
    const hovered = document.selection.objectIds[0]!;
    document = actual.workflow.applyNativeArtLineToolAtPoint(document, { x: 420, y: ARROW_Y.selected }, { x: 580, y: ARROW_Y.selected }, "tool.art.reactionArrow");
    arrows = { hovered, selected: document.selection.objectIds[0]! };
  }
  if (!options.arrows) document = actual.workflow.selectDocumentObjects(document, pageId, [...selected]);
  return { document, arrows };
}

/** `document` with B's b0 given charge 1: what a defective builder would also do. */
function chargeB(document: ChemDraftDocument): ChemDraftDocument {
  const b = document.pages[0]!.objects.find(object => object.id === "B") as MoleculeObject;
  return applyPatch(document, { op: "updateObject", objectId: "B", changes: {
    atoms: b.atoms.map(atom => atom.id === "b0" ? { ...atom, formalCharge: 1 } : atom)
  } }, { now });
}

const B_CHARGED = (operation: "delete" | "erase") =>
  `Cannot ${operation} without changing chemistry: atom "b0" of molecule "B" would have charge 1 and 0 radical marks instead of 0 and 0.`;

type Actual = {
  workflow: typeof import("./documentWorkflow");
  region: typeof import("./documentWindow/selection/regionSelection");
};
let actual: Actual;

beforeAll(async () => {
  await ensureOclResources();
  actual = {
    workflow: await vi.importActual<typeof import("./documentWorkflow")>("./documentWorkflow"),
    region: await vi.importActual<typeof import("./documentWindow/selection/regionSelection")>("./documentWindow/selection/regionSelection")
  };
});

function restoreBuilders() {
  vi.mocked(workflow.deleteSelectedDocumentObjects).mockImplementation(actual.workflow.deleteSelectedDocumentObjects);
  vi.mocked(workflow.applyNativeMoleculeDeleteTarget).mockImplementation(actual.workflow.applyNativeMoleculeDeleteTarget);
  vi.mocked(workflow.applyNativeMoleculePartDeleteTargets).mockImplementation(actual.workflow.applyNativeMoleculePartDeleteTargets);
  vi.mocked(workflow.normalizeCommittedDocument).mockImplementation(actual.workflow.normalizeCommittedDocument);
  vi.mocked(regionSelection.applyEraserSweep).mockImplementation(actual.region.applyEraserSweep);
}

/** `document` with B's bond made double. */
function doubleB(document: ChemDraftDocument): ChemDraftDocument {
  const b = document.pages[0]!.objects.find(object => object.id === "B") as MoleculeObject;
  return applyPatch(document, { op: "updateObject", objectId: "B", changes: {
    bonds: b.bonds.map(bond => ({ ...bond, order: "double" as const }))
  } }, { now });
}

describe.each(["macos", "windows"] as const)("delete commits scoped to what they removed (%s)", platform => {
  let container: HTMLDivElement, root: Root;
  let frames: Map<number, FrameRequestCallback>, frameId: number;
  const pageRect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    frames = new Map(); frameId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frames.set(++frameId, callback); return frameId; });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id); });
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.releasePointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    restoreBuilders();
    vi.mocked(workflow.deleteSelectedDocumentObjects).mockClear();
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    restoreBuilders();
    vi.unstubAllGlobals();
  });

  let mounted: ChemDraftDocument;
  async function mount(initialDocument: ChemDraftDocument, tool = "tool.select") {
    await act(async () => root.render(createElement(MainWindow, { initialDocument, initialActiveToolCommandId: tool,
      initialPaletteMode: "hidden", nativePalette: true, initialRulersVisible: false, initialCrosshairsVisible: false,
      shortcutPlatform: platform })));
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => pageRect;
    await act(async () => { await Promise.resolve(); });
    mounted = doc();
  }
  const agent = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const doc = () => agent().document;
  const objectsOf = (document: ChemDraftDocument) => document.pages.map(page => page.objects);
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  const status = () => Array.from(container.querySelectorAll('[role="status"][aria-live="polite"]'))
    .map(region => region.textContent ?? "").find(text => text.trim().length > 0) ?? "";
  const moleculeIn = (document: ChemDraftDocument, id: string) =>
    document.pages[0]!.objects.find(object => object.id === id) as MoleculeObject | undefined;
  const element = (objectId: string) => container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`) ?? container.querySelector<HTMLElement>(".page")!;
  const flushFrames = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(performance.now())); };

  function pointer(target: EventTarget, type: "pointerdown" | "pointermove" | "pointerup", point: Point, pointerId: number, buttons?: number) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
      buttons: buttons ?? (type === "pointerup" ? 0 : 1), clientX: point.x, clientY: point.y, detail: 1 });
    Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
    target.dispatchEvent(event);
  }
  async function hover(objectId: string | undefined, point: Point) {
    await act(async () => {
      pointer(objectId ? element(objectId) : container.querySelector(".page")!, "pointermove", point, 1, 0);
      flushFrames();
    });
  }
  async function click(objectId: string, point: Point, pointerId: number) {
    await act(async () => { pointer(element(objectId), "pointerdown", point, pointerId); flushFrames(); });
    await act(async () => { pointer(element(objectId), "pointerup", point, pointerId); flushFrames(); });
  }
  async function sweep(from: Point, to: Point, pointerId: number) {
    const page = container.querySelector(".page")!;
    await act(async () => {
      pointer(page, "pointerdown", from, pointerId);
      pointer(page, "pointermove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, pointerId);
      pointer(page, "pointermove", to, pointerId);
      flushFrames();
    });
    await act(async () => { pointer(page, "pointerup", to, pointerId); flushFrames(); });
  }
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
    await act(async () => { await Promise.resolve(); });
  }
  const remove = () => command("edit.forwardDeleteHoveredNativeTarget");

  /** The chemistry the cases compare: n's charge (undefined once N is gone), B's charges and identity. */
  function chemistry(document = doc()) {
    const a = moleculeIn(document, "A");
    const b = moleculeIn(document, "B")!;
    return {
      n: a && { formalCharge: a.atoms[0]!.formalCharge, markCharge: a.atoms[0]!.markCharge ?? 0 },
      plus: document.pages[0]!.objects.some(object => object.id === "plus"),
      bCharges: b.atoms.map(atom => atom.formalCharge ?? 0),
      bSmiles: nativeSingleBondGraphSmiles(b.atoms, b.bonds),
      bFormula: nativeSingleBondGraphMetadata(b.atoms, b.bonds).formula
    };
  }
  const neutralB = { bCharges: [0, 0], bSmiles: "CC", bFormula: "C2H6" };
  const original = { n: { formalCharge: 1, markCharge: 1 }, plus: true, ...neutralB };

  /** N as drawn and the + as placed: the atom, and the mark's anchor (its link to N) and position. */
  function placement(document = doc()) {
    const n = moleculeIn(document, "A")?.atoms.find(atom => atom.id === "n");
    const mark = document.pages[0]!.objects.find(object => object.id === "plus") as ElectronMarkObject | undefined;
    return { n, plus: mark && { anchor: mark.anchor, x: mark.x, y: mark.y, width: mark.width, height: mark.height } };
  }

  /** The delete added exactly one history entry, and one Undo puts N, its charge and its + back exactly. */
  async function expectOneUndoRestores() {
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    expect(chemistry()).toStrictEqual(original);
    expect(placement()).toStrictEqual(placement(mounted));
    expect(placement(mounted).plus?.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "n" });
    expect(canUndo()).toBe("false");
    expect(container.querySelector("main")?.getAttribute("data-can-redo")).toBe("true");
  }

  describe("accepted", () => {
    it("the + selected alone, Delete: n neutral, B untouched, one Undo restores n's charge and its +", async () => {
      await mount(drawing(["plus"]).document);
      expect(chemistry()).toStrictEqual(original);
      await remove();
      expect(status()).not.toMatch(/^Cannot/);
      expect(chemistry()).toStrictEqual({ n: { formalCharge: 0, markCharge: 0 }, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });

    it("a group of the + and T selected, Delete: accepted, n neutral, B untouched", async () => {
      await mount(drawing(["G"], { group: true }).document);
      expect(doc().selection.objectIds).toStrictEqual(["G"]);
      await remove();
      expect(status()).toBe("Deleted selected object");
      expect(chemistry()).toStrictEqual({ n: { formalCharge: 0, markCharge: 0 }, plus: false, ...neutralB });
      expect(doc().pages[0]!.objects.some(object => object.id === "T" || object.id === "G")).toBe(false);
      await expectOneUndoRestores();
    });

    it("N selected, Delete: N and its + go, B beside it stays CC with charges [0, 0], one Undo restores both", async () => {
      await mount(drawing(["A"]).document);
      await remove();
      expect(status()).toBe("Deleted selected object");
      expect(chemistry()).toStrictEqual({ n: undefined, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });

    it("N as the selected native part, Delete: N and its + go through the part delete", async () => {
      await mount(drawing().document);
      await click("A", { x: 200, y: 200 }, 11);
      expect(agent().selectedNativeMoleculePart).toMatchObject({ objectId: "A", kind: "atom", atomId: "n" });
      await hover(undefined, { x: 700, y: 300 });
      await remove();
      expect(status()).toBe("Deleted carbon atom");
      expect(chemistry()).toStrictEqual({ n: undefined, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });

    it("N hovered, Delete: N and its + go through the hovered-atom delete", async () => {
      await mount(drawing().document);
      await hover("A", { x: 200, y: 200 });
      expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", objectId: "A", atomId: "n" });
      await remove();
      expect(status()).toBe("Deleted N atom");
      expect(chemistry()).toStrictEqual({ n: undefined, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });

    it("a hovered arrow, Delete under the arrow tool: the arrow goes, the chemistry stays", async () => {
      const { document, arrows } = drawing([], { arrows: true });
      await mount(document, "tool.art.reactionArrow");
      await hover(arrows!.hovered, { x: 500, y: ARROW_Y.hovered });
      await remove();
      expect(status()).toBe("Deleted arrow");
      expect(doc().pages[0]!.objects.some(object => object.id === arrows!.hovered)).toBe(false);
      expect(chemistry()).toStrictEqual(original);
    });

    it("the eraser pressed on the +: n neutral, B untouched", async () => {
      await mount(drawing().document, "tool.eraser");
      await click("plus", PLUS_CENTER, 21);
      expect(status()).toBe("Erased object");
      expect(chemistry()).toStrictEqual({ n: { formalCharge: 0, markCharge: 0 }, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });

    it("an eraser sweep over the + alone: n neutral, B untouched", async () => {
      await mount(drawing().document, "tool.eraser");
      await sweep({ x: PLUS_CENTER.x - 5, y: PLUS_CENTER.y - 5 }, { x: PLUS_CENTER.x + 5, y: PLUS_CENTER.y + 3 }, 31);
      expect(status()).toBe("Erased 1 object");
      expect(chemistry()).toStrictEqual({ n: { formalCharge: 0, markCharge: 0 }, plus: false, ...neutralB });
      await expectOneUndoRestores();
    });
  });

  describe("two pages", () => {
    // Isolated N+ molecules: A (with its + "plus") on page 1 and NB on page 2, NB's + with id `plusId`;
    // with `withO`, page 2 also holds an O- (OM) whose - ("minus") is near NB's +.
    function twoPages(plusId: string, selected: readonly string[], withO = false) {
      const first = drawing().document;
      const pageOne = first.pages[0]!;
      const oMinus = molecule("OM", [{ id: "o", element: "O", x: 228, y: 186, formalCharge: -1, markCharge: -1 }], []);
      const minus: ElectronMarkObject = { ...plus, id: "minus", charge: -1, anchor: { kind: "atom", objectId: "OM", atomId: "o" },
        x: 234, y: 170 };
      const pageTwo = { ...pageOne, id: "page-2", objects: [
        molecule("NB", [{ id: "n", element: "N", x: 200, y: 200, formalCharge: 1, markCharge: 1 }], []),
        { ...plus, id: plusId, anchor: { kind: "atom", objectId: "NB", atomId: "n" } } as ElectronMarkObject,
        ...(withO ? [oMinus, minus] : [])
      ] };
      return actual.workflow.selectDocumentObjects(
        actual.workflow.normalizeCommittedDocument({ ...first, pages: [{ ...pageOne, objects: pageOne.objects.filter(object => object.id === "A" || object.id === "plus") }, pageTwo] }),
        "page-2", [...selected]);
    }
    const atomOn = (document: ChemDraftDocument, pageIndex: number, id: string) =>
      (document.pages[pageIndex]!.objects.find(object => object.id === id && object.type === "molecule") as MoleculeObject | undefined)?.atoms[0];
    const marksOn = (document: ChemDraftDocument, pageIndex: number) => document.pages[pageIndex]!.objects
      .filter((object): object is ElectronMarkObject => object.type === "electron-mark")
      .map(mark => ({ id: mark.id, anchor: mark.anchor, x: mark.x, y: mark.y }));
    const REUSED = 'Cannot delete without changing chemistry: charge mark "plus" shares its id with an object on another page';

    const TARGET_REUSED = (operation: "delete" | "erase") =>
      `Cannot ${operation} without changing chemistry: object "plus" shares its id with an object on another page`;

    /** `gesture` (Delete by default), then: refused with `message`, both pages, the selection and history exactly as they were. */
    async function expectReusedRefusal(message = REUSED, gesture: () => Promise<void> = remove) {
      const before = doc();
      const history = { canUndo: canUndo(), canRedo: container.querySelector("main")?.getAttribute("data-can-redo") };
      await gesture();
      expect(status()).toBe(message);
      expect(doc().pages).toStrictEqual(before.pages);
      expect(doc().selection).toStrictEqual(before.selection);
      expect({ canUndo: canUndo(), canRedo: container.querySelector("main")?.getAttribute("data-can-redo") }).toStrictEqual(history);
      expect(atomOn(doc(), 0, "A")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      expect(marksOn(doc(), 0)).toStrictEqual([{ id: "plus", anchor: { kind: "atom", objectId: "A", atomId: "n" }, x: plus.x, y: plus.y }]);
    }

    it("page 2's + selected, its id \"plus\" also page 1's +: Delete is refused, A and NB stay +1", async () => {
      await mount(twoPages("plus", ["plus"]));
      expect(doc().selection).toMatchObject({ pageId: "page-2", objectIds: ["plus"] });
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      const pageTwoMarks = marksOn(doc(), 1);
      await expectReusedRefusal(TARGET_REUSED("delete"));
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      expect(marksOn(doc(), 1)).toStrictEqual(pageTwoMarks);
    });

    it("the eraser pressed on a + whose id \"plus\" is held on both pages: refused, A and NB stay +1", async () => {
      // The window draws the first page, so the press lands on the + drawn there; its id is also page 2's +.
      await mount(twoPages("plus", []), "tool.eraser");
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      const pageTwoMarks = marksOn(doc(), 1);
      await expectReusedRefusal(TARGET_REUSED("erase"), () => click("plus", PLUS_CENTER, 22));
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
      expect(marksOn(doc(), 1)).toStrictEqual(pageTwoMarks);
    });

    it("NB and the - of O selected on page 2, NB's + with the id \"plus\": refused, O stays -1, A stays +1", async () => {
      await mount(twoPages("plus", ["NB", "minus"], true));
      expect(doc().selection).toMatchObject({ pageId: "page-2", objectIds: ["NB", "minus"] });
      expect(atomOn(doc(), 1, "OM")).toMatchObject({ formalCharge: -1, markCharge: -1 });
      await expectReusedRefusal();
      expect(atomOn(doc(), 1, "OM")).toMatchObject({ formalCharge: -1, markCharge: -1 });
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
    });

    it("NB selected on page 2 alone, its + with the id \"plus\": refused, both pages unchanged", async () => {
      await mount(twoPages("plus", ["NB"]));
      await expectReusedRefusal();
      expect(atomOn(doc(), 1, "NB")).toMatchObject({ formalCharge: 1, markCharge: 1 });
    });

    it("NB selected on page 2, its + with a unique id: NB and its + go, page 1 unchanged, one Undo restores both", async () => {
      await mount(twoPages("plusB", ["NB"]));
      const before = doc();
      await remove();
      expect(status()).toBe("Deleted selected object");
      expect(doc().pages[0]).toStrictEqual(before.pages[0]);
      expect(atomOn(doc(), 1, "NB")).toBeUndefined();
      expect(marksOn(doc(), 1)).toStrictEqual([]);
      expect(canUndo()).toBe("true");
      await command("edit.undo");
      expect(objectsOf(doc())).toStrictEqual(objectsOf(before));
      expect(canUndo()).toBe("false");
    });
  });

  describe("refused when the builder would also charge B", () => {
    /** Runs `gesture` with `wrap` making its builder wrong, and checks that nothing changed but the status. */
    async function expectRefused(operation: "delete" | "erase", wrap: () => void, gesture: () => Promise<void>) {
      const before = { objects: objectsOf(doc()), canUndo: canUndo(), selection: doc().selection,
        nativePart: agent().selectedNativeMoleculePart };
      wrap();
      try { await gesture(); } finally { restoreBuilders(); }
      expect(status()).toBe(B_CHARGED(operation));
      expect(objectsOf(doc())).toStrictEqual(before.objects);
      expect(canUndo()).toBe(before.canUndo);
      expect(doc().selection).toStrictEqual(before.selection);
      return before;
    }

    it("selected objects: T selected, Delete", async () => {
      await mount(drawing(["T"]).document);
      await expectRefused("delete", () => vi.mocked(workflow.deleteSelectedDocumentObjects)
        .mockImplementation((...args) => chargeB(actual.workflow.deleteSelectedDocumentObjects(...args))), remove);
    });

    it("pending typing in the reopened text T: the refused Delete records no typing entry and leaves the editor open", async () => {
      await mount(drawing().document);
      expect(canUndo()).toBe("false");
      await command("tool.text");
      const visual = container.querySelector('[data-page-svg-object-visual="T"]')!;
      expect(visual).not.toBeNull();
      await act(async () => { pointer(visual, "pointerdown", { x: 610, y: 110 }, 41); });
      await act(async () => { pointer(visual, "pointerup", { x: 610, y: 110 }, 41); });
      const editor = () => container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(editor()).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), "ab");
        editor()!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await expectRefused("delete", () => {
        vi.mocked(workflow.deleteSelectedDocumentObjects)
          .mockImplementation((...args) => chargeB(actual.workflow.deleteSelectedDocumentObjects(...args)));
        vi.mocked(workflow.applyNativeMoleculeDeleteTarget)
          .mockImplementation((...args) => chargeB(actual.workflow.applyNativeMoleculeDeleteTarget(...args)));
        vi.mocked(workflow.applyNativeMoleculePartDeleteTargets)
          .mockImplementation((...args) => chargeB(actual.workflow.applyNativeMoleculePartDeleteTargets(...args)));
      }, remove);
      expect(canUndo()).toBe("false");
      expect(editor()?.value).toBe("ab");
    });

    it("a bond-order fault in the normalized candidate, B untouched by the builder: refused naming the bond", async () => {
      await mount(drawing(["T"]).document);
      const before = { objects: objectsOf(doc()), canUndo: canUndo() };
      vi.mocked(workflow.normalizeCommittedDocument)
        .mockImplementation((document, ...rest) => doubleB(actual.workflow.normalizeCommittedDocument(document, ...rest)));
      try { await remove(); } finally { restoreBuilders(); }
      expect(status()).toBe('Cannot delete without changing chemistry: bond "bb" of molecule "B" would be double instead of single.');
      expect(objectsOf(doc())).toStrictEqual(before.objects);
      expect(canUndo()).toBe(before.canUndo);
    });

    it("selected parts: p2 the selected native part, Delete", async () => {
      await mount(drawing().document);
      await click("P", { x: 350, y: 400 }, 12);
      await hover(undefined, { x: 700, y: 300 });
      const before = await expectRefused("delete", () => vi.mocked(workflow.applyNativeMoleculePartDeleteTargets)
        .mockImplementation((...args) => chargeB(actual.workflow.applyNativeMoleculePartDeleteTargets(...args))), remove);
      expect(before.nativePart).toMatchObject({ objectId: "P", kind: "atom", atomId: "p2" });
      expect(agent().selectedNativeMoleculePart).toStrictEqual(before.nativePart);
    });

    it("hovered atom: p2 hovered, Delete", async () => {
      await mount(drawing().document);
      await hover("P", { x: 350, y: 400 });
      expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", objectId: "P", atomId: "p2" });
      await expectRefused("delete", () => vi.mocked(workflow.applyNativeMoleculeDeleteTarget)
        .mockImplementation((...args) => chargeB(actual.workflow.applyNativeMoleculeDeleteTarget(...args))), remove);
      expect(agent().hoveredNativeTarget).toMatchObject({ kind: "atom", objectId: "P", atomId: "p2" });
    });

    it("hovered arrow: the first arrow hovered, the second selected, Delete under the arrow tool", async () => {
      const { document, arrows } = drawing([], { arrows: true });
      await mount(document, "tool.art.reactionArrow");
      await hover(arrows!.hovered, { x: 500, y: ARROW_Y.hovered });
      vi.mocked(workflow.deleteSelectedDocumentObjects).mockClear();
      await expectRefused("delete", () => vi.mocked(workflow.deleteSelectedDocumentObjects)
        .mockImplementation((...args) => chargeB(actual.workflow.deleteSelectedDocumentObjects(...args))), remove);
      expect(doc().selection.objectIds).toStrictEqual([arrows!.selected]);
      expect(vi.mocked(workflow.deleteSelectedDocumentObjects)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(workflow.deleteSelectedDocumentObjects).mock.calls[0]![0].selection.objectIds).toStrictEqual([arrows!.hovered]);
    });

    it("eraser click: p2 pressed", async () => {
      await mount(drawing().document, "tool.eraser");
      await expectRefused("erase", () => vi.mocked(workflow.applyNativeMoleculeDeleteTarget)
        .mockImplementation((...args) => chargeB(actual.workflow.applyNativeMoleculeDeleteTarget(...args))),
      () => click("P", { x: 350, y: 400 }, 22));
    });

    it("eraser sweep over p2, with p0 selected before: the selection the press set aside comes back", async () => {
      await mount(drawing().document);
      await click("P", { x: 300, y: 400 }, 13);
      await command("tool.eraser");
      const before = await expectRefused("erase", () => vi.mocked(regionSelection.applyEraserSweep)
        .mockImplementation((...args) => chargeB(actual.region.applyEraserSweep(...args))),
      () => sweep({ x: 343, y: 380 }, { x: 357, y: 420 }, 32));
      expect(before.nativePart).toMatchObject({ objectId: "P", kind: "atom", atomId: "p0" });
      expect(agent().selectedNativeMoleculePart).toMatchObject({ objectId: "P", kind: "atom", atomId: "p0" });
      expect(container.querySelector("[data-eraser-preview-atom], [data-eraser-preview-bond], [data-eraser-preview-object]")).toBeNull();
    });
  });
});

describe("chemistryEditRefusalText", () => {
  it.each([
    ['Cannot delete without changing the chemistry of molecule "B": its atom "b0" would have charge 1 and 0 radical marks instead of 0 and 0.',
      'Cannot delete without changing chemistry: atom "b0" of molecule "B" would have charge 1 and 0 radical marks instead of 0 and 0.'],
    ['Cannot erase without changing the chemistry of molecule "B": its bond "bb" would be double instead of single. (and 1 more)',
      'Cannot erase without changing chemistry: bond "bb" of molecule "B" would be double instead of single. (and 1 more)'],
    ['Cannot cut without changing the chemistry of molecule "B": it would gain atom "b2" (C).',
      'Cannot cut without changing chemistry: molecule "B" would gain atom "b2" (C).'],
    ['Cannot delete without changing the chemistry of molecule "B": it would be removed.',
      'Cannot delete without changing chemistry: molecule "B" would be removed.'],
    ['Cannot delete without changing the chemistry of molecule "B": the label of its atom "b0" would be read with its bond on the right instead of the left.',
      'Cannot delete without changing chemistry: molecule "B": the label of its atom "b0" would be read with its bond on the right instead of the left.'],
    ['Cannot delete yet: checking the stereochemistry of molecule "B" is still starting; try again in a moment.',
      'Cannot delete yet: checking the stereochemistry of molecule "B" is still starting; try again in a moment.']
  ])("%s", (message, expected) => {
    expect(chemistryEditRefusalText(message)).toBe(expected);
  });
});
