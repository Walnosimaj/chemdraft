// @vitest-environment jsdom
// text-tool-drag-box-ignored: with the Text tool, dragging out a box about 4 inches wide was ignored, and the press left
// a small default "Text" box at the drag start. The dragged rectangle now sets the new box's position (its top-left
// corner) and its wrap width, through the same fixed-width frame an edge drag of the box sets (`textBoxSizingMode`
// "fixed-width"), so the box wraps at that width. A plain click, below the drag threshold, still places today's
// default box. The box, its frame and its typing are one Undo entry. Real pointer events through the mounted main
// window (sessionDrivers), on every platform.
//
// A dragged-out box stays plain text when it closes (owner decision, J10a, final): typed OH, N or Zn2+ never becomes an
// atom label, a relabel of an atom under or near it, or a stand-alone ion, however it closes, and also when the drag
// came back to the click's frame. A click-placed box converts as on main. And the drag-out ends whenever its pointer is
// no longer the user's to drag with: a capture that fails (the press is a click), a lost capture, the window losing
// focus and Escape in the box (all cancel it: the box as its press placed it), and a move with no button down after
// a missed release (it ends at its last frame). A host with no pointer capture at all still drags over the page.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  applyPatches, type ChemDraftDocument, type ElectronMarkObject, type GraphicObject, type MoleculeObject, type TextObject
} from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import { activateDocumentTabCommandId } from "./commands";
import {
  applyChargeToolAtPoint, createPhase4Document, insertNativeArtGraphicObject, insertNativeTextObject, selectDocumentObjects
} from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost, type SessionPoint } from "./testSupport/sessionDrivers";

const MOUSE = 1;
/** About 4 inches at 96 CSS px per inch. */
const FOUR_INCHES = 384;
const INSERTED_STATUS = "Inserted text - type to replace placeholder";
const LONG_TEXT = "A sentence long enough to need several lines inside a box four inches wide, as typed notes are.";

function texts(host: SessionHost): TextObject[] {
  return host.document().pages[0].objects.filter((object): object is TextObject => object.type === "text");
}

function onlyText(host: SessionHost): TextObject {
  const all = texts(host);
  expect(all).toHaveLength(1);
  return all[0]!;
}

function editor(host: SessionHost): HTMLTextAreaElement | null {
  return host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
}

/** The box a click with the Text tool places at `point`, as the document builder makes it. */
function defaultBoxAt(point: SessionPoint): TextObject {
  const placed = insertNativeTextObject(createPhase4Document("Reference"), point, "Text");
  return placed.pages[0].objects.find((object): object is TextObject => object.type === "text")!;
}

/** A Text tool press at `from`, moved through `moves`, released at the last point. */
async function drag(host: SessionHost, from: SessionPoint, moves: SessionPoint[]) {
  await host.command("tool.text");
  host.separatePresses();
  await host.pointer(host.page(), "pointerdown", from, MOUSE);
  for (const point of moves) {
    await host.pointerToOwner("pointermove", point, MOUSE);
    await host.flushFrames();
  }
  await host.pointerToOwner("pointerup", moves.at(-1) ?? from, MOUSE);
  await host.flushFrames();
}

async function type(host: SessionHost, value: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the text editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Escape closes the new box's editor, keeping it, so Undo and Redo reach the drawing's history. */
async function closeEditor(host: SessionHost) {
  await host.key("Escape");
  expect(editor(host)).toBeNull();
}

describe.each(SESSION_PLATFORMS)("dragging out a text box with the Text tool (%s)", platform => {
  const mount = (document: ChemDraftDocument = createPhase4Document("Drag out")) =>
    mountSessionHost({ document, platform });

  it("a 4-inch drag gives a box at the drag's corner whose wrap width is the dragged width", async () => {
    const host = await mount();
    try {
      const from = { x: 100, y: 120 };
      const to = { x: from.x + FOUR_INCHES, y: 170 };
      await drag(host, from, [{ x: 160, y: 140 }, to]);
      const box = onlyText(host);
      expect(box).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: "Text" });
      expect(box.style.textBoxSizingMode).toBe("fixed-width");
      // The new box is open for typing, its placeholder pending, as after a click.
      expect(editor(host)).not.toBeNull();
      expect(host.status()).toBe(INSERTED_STATUS);
      expect(host.captures.owner(MOUSE)).toBeUndefined();

      // It wraps at that width: a long line keeps the width and grows the box downward.
      const oneLineHeight = box.height;
      await type(host, LONG_TEXT);
      const typed = onlyText(host);
      expect(typed).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: LONG_TEXT });
      expect(typed.height).toBeGreaterThan(oneLineHeight * 1.5);

      // Placement, frame and typing are one Undo entry.
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(texts(host)).toEqual([]);
      await host.command("edit.redo");
      expect(onlyText(host)).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: LONG_TEXT });
    } finally { await host.dispose(); }
  });

  it("a drag up and to the left places the box at the rectangle's top-left corner", async () => {
    const host = await mount();
    try {
      await drag(host, { x: 500, y: 300 }, [{ x: 400, y: 280 }, { x: 200, y: 250 }]);
      const box = onlyText(host);
      expect(box).toMatchObject({ x: 200, y: 250, width: 300 });
      expect(box.style.textBoxSizingMode).toBe("fixed-width");
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a plain click still places today's default box at the press", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await drag(host, at, []);
      const box = onlyText(host);
      const expected = defaultBoxAt(at);
      expect(box).toMatchObject({ x: expected.x, y: expected.y, width: expected.width, height: expected.height, text: "Text" });
      expect(box.style.textBoxSizingMode).toBe("auto");
      expect(editor(host)).not.toBeNull();
      expect(host.status()).toBe(INSERTED_STATUS);
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a jitter below the drag threshold is a click: the default box", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await drag(host, at, [{ x: 142, y: 161 }]);
      const expected = defaultBoxAt(at);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      expect(onlyText(host).style.textBoxSizingMode).toBe("auto");
    } finally { await host.dispose(); }
  });

  it("a bare press holds nothing: Undo works before the release, as after a click", async () => {
    const host = await mount();
    try {
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", { x: 140, y: 160 }, MOUSE);
      expect(texts(host)).toHaveLength(1);
      await closeEditor(host);
      await host.command("edit.undo");
      expect(texts(host)).toEqual([]);
      await host.pointerToOwner("pointerup", { x: 140, y: 160 }, MOUSE);
      expect(texts(host)).toEqual([]);
    } finally { await host.dispose(); }
  });

  it("typing while the drag is still held ends the drag there and keeps every typed character", async () => {
    const host = await mount();
    try {
      const from = { x: 100, y: 120 };
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", from, MOUSE);
      await host.pointerToOwner("pointermove", { x: from.x + FOUR_INCHES, y: 150 }, MOUSE);
      expect(onlyText(host).width).toBe(FOUR_INCHES);
      await type(host, "Hello");
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES });
      // Later moves, the release and a cancel write nothing over the typing.
      await host.pointerToOwner("pointermove", { x: from.x + 40, y: 150 }, MOUSE);
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES, x: from.x, y: from.y });
      await host.pointerToOwner("pointerup", { x: from.x + 40, y: 150 }, MOUSE);
      await host.flushFrames();
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES, x: from.x, y: from.y });
      expect(editor(host)?.value).toBe("Hello");
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a canceled drag leaves the default box, still one Undo entry", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", at, MOUSE);
      await host.pointerToOwner("pointermove", { x: at.x + FOUR_INCHES, y: at.y + 30 }, MOUSE);
      expect(onlyText(host).width).toBe(FOUR_INCHES);
      await host.pointerToOwner("pointercancel", { x: at.x + FOUR_INCHES, y: at.y + 30 }, MOUSE);
      await host.flushFrames();
      const expected = defaultBoxAt(at);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });
});

/** A C–C bond, c1 at (300, 300) and c2 to its right: both atoms terminal. */
const C1 = { x: 300, y: 300 };

function bondMolecule(): MoleculeObject {
  return {
    id: "cc", type: "molecule", x: 290, y: 290, width: 60, height: 20, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "c1", element: "C", x: C1.x, y: C1.y, formalCharge: 0 },
      { id: "c2", element: "C", x: 340, y: 300, formalCharge: 0 }
    ],
    bonds: [{ id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" }]
  };
}

function bondDocument(): ChemDraftDocument {
  const start = createPhase4Document("Drag-out beside a carbon");
  return applyPatches(start, [{ op: "addObject", pageId: start.pages[0].id, object: bondMolecule() }]);
}

/** The bond, under a filled rectangle drawn over c1: a press on the rectangle reaches the Text tool's shape path. */
function shapeOverAtomDocument(): ChemDraftDocument {
  const withShape = insertNativeArtGraphicObject(bondDocument(), { x: 120, y: 120 }, "tool.art.rect");
  const shape = withShape.pages[0].objects.find((object): object is GraphicObject => object.type === "graphic")!;
  return selectDocumentObjects(applyPatches(withShape, [{ op: "updateObject", objectId: shape.id, changes: {
    x: C1.x - 30, y: C1.y - 30, width: 60, height: 60, style: { ...shape.style, fillColor: "#ff0000", fillMode: "solid" }
  } }], { now: phase4Timestamp }), withShape.pages[0].id, []);
}

/** The bond, and a + sign tied to no atom 18 px above `near`, as an opened file keeps it. */
function looseSignDocument(near: SessionPoint): ChemDraftDocument {
  const withBond = bondDocument();
  const placed = applyChargeToolAtPoint(withBond, 1, { x: 700, y: 80 });
  const plus = placed.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
  const center = { x: near.x, y: near.y - 18 };
  return applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
    x: center.x - plus.width / 2, y: center.y - plus.height / 2, anchor: { kind: "point", point: center },
    atomAssociation: undefined
  } }], { now: phase4Timestamp });
}

/** Everything on the page that is not text: atoms, bonds, charges, marks and shapes the close must leave alone. */
function drawingOutsideText(host: SessionHost) {
  return host.document().pages[0].objects.filter(object => object.type !== "text");
}

interface DragOutScene {
  readonly name: string;
  document(): ChemDraftDocument;
  /** Where the press lands, and what receives it. */
  press: SessionPoint;
  target(host: SessionHost): Element;
  /** The pointer's path out from the press, past the drag threshold; the release is at the last point. */
  moves: SessionPoint[];
}

function shapeTarget(host: SessionHost): Element {
  const shape = host.document().pages[0].objects.find(object => object.type === "graphic")!;
  const target = host.objectElement(shape.id).querySelector(".graphic-glyph-hit-target");
  if (!target) throw new Error("Expected the rectangle's hit target.");
  return target;
}

const LOOSE_SIGN_PRESS = { x: 140, y: 520 };
const DRAG_OUT_SCENES: readonly DragOutScene[] = [
  {
    // Pressed on blank paper 80 px below c1, dragged up and right: the box's top-left corner lands exactly on c1.
    name: "its corner lands on a terminal atom",
    document: bondDocument, press: { x: C1.x, y: C1.y + 80 }, target: host => host.page(),
    moves: [{ x: 450, y: 340 }, { x: 600, y: C1.y }]
  },
  {
    // Pressed 18 px from c1 (outside the atom's reach), dragged so the box covers c1 and the bond.
    name: "it covers a terminal atom it was pressed beside",
    document: bondDocument, press: { x: C1.x - 12, y: C1.y + 14 }, target: host => host.page(),
    moves: [{ x: 400, y: 290 }, { x: 600, y: C1.y - 20 }]
  },
  {
    // Pressed on a shape 4 px from the c1 it covers: a click there places the box within the atom's reach.
    name: "it is pressed on a shape covering a terminal atom",
    document: shapeOverAtomDocument, press: { x: C1.x, y: C1.y + 4 }, target: shapeTarget,
    moves: [{ x: 420, y: 320 }, { x: 600, y: 340 }]
  },
  {
    // A loose + sign 18 px above the press, inside the dragged box: an ion or atom made there would meet it.
    name: "a loose + sign lies beside it",
    document: () => looseSignDocument(LOOSE_SIGN_PRESS), press: LOOSE_SIGN_PRESS, target: host => host.page(),
    moves: [{ x: 220, y: 500 }, { x: 420, y: 480 }]
  }
];

const TYPED = ["OH", "N", "Zn2+"] as const;

/** Presses the Text tool at the scene's press and drags along its moves, holding the button (no release). */
async function pressAndDragOut(host: SessionHost, scene: DragOutScene) {
  await host.command("tool.text");
  host.separatePresses();
  await host.pointer(scene.target(host), "pointerdown", scene.press, MOUSE);
  expect(texts(host)).toHaveLength(1);
  expect(editor(host)).not.toBeNull();
  for (const point of scene.moves) {
    await host.pointerToOwner("pointermove", point, MOUSE);
    await host.flushFrames();
  }
  expect(onlyText(host).style.textBoxSizingMode).toBe("fixed-width");
}

/** A press and release on bare page far from everything, with the Text tool still active: it closes the box. */
async function clickAway(host: SessionHost) {
  await host.pointer(host.page(), "pointerdown", { x: 60, y: 900 }, MOUSE);
  await host.pointerToOwner("pointerup", { x: 60, y: 900 }, MOUSE);
  await host.flushFrames();
}

/** The box closed as typed text: still there, nothing else on the page changed, no atom added, no status of a conversion. */
function expectStayedText(host: SessionHost, value: string, outside: ReturnType<typeof drawingOutsideText>) {
  expect(editor(host)).toBeNull();
  expect(onlyText(host).text).toBe(value);
  expect(drawingOutsideText(host)).toEqual(outside);
  expect(host.status()).not.toMatch(/Converted|Placed|Text kept/);
}

// Owner decision (J10a, final): a box made by dragging out with the Text tool stays plain text when it closes. Typed
// text never becomes an atom label, a relabel of an atom under or near it, or a stand-alone ion, whatever lies there.
describe.each(SESSION_PLATFORMS)("a dragged-out text box stays plain text when it closes (%s)", platform => {
  describe.each(DRAG_OUT_SCENES)("when $name", scene => {
    it.each(TYPED)("%s stays text, typed after the release", async value => {
      const host = await mountSessionHost({ document: scene.document(), platform });
      try {
        const outside = drawingOutsideText(host);
        await pressAndDragOut(host, scene);
        await host.pointerToOwner("pointerup", scene.moves.at(-1)!, MOUSE);
        await host.flushFrames();
        await type(host, value);
        await clickAway(host);
        expectStayedText(host, value, outside);
        // Placement, frame and typing are still the box's one Undo entry.
        await host.historyStacks({ past: 1, future: 0 });
      } finally { await host.dispose(); }
    });

    it.each(TYPED)("%s stays text, typed before the release", async value => {
      const host = await mountSessionHost({ document: scene.document(), platform });
      try {
        const outside = drawingOutsideText(host);
        await pressAndDragOut(host, scene);
        await type(host, value);
        await host.pointerToOwner("pointerup", scene.moves.at(-1)!, MOUSE);
        await host.flushFrames();
        await host.command("tool.select");
        expectStayedText(host, value, outside);
      } finally { await host.dispose(); }
    });
  });

  // Every way the box can close: none converts it. Enter is no close (it types a line break), as on main.
  const corner = DRAG_OUT_SCENES[0]!;
  const CLOSES = ["Escape", "click-away", "tool switch", "tab switch", "Save while open, then click-away"] as const;
  describe.each(CLOSES)("closed by %s", ending => {
    it.each(TYPED)("%s over a terminal atom stays text", async value => {
      const host = await mountSessionHost({ document: corner.document(), platform });
      try {
        const outside = drawingOutsideText(host);
        const tab = host.activeTabId();
        await pressAndDragOut(host, corner);
        await host.pointerToOwner("pointerup", corner.moves.at(-1)!, MOUSE);
        await host.flushFrames();
        await type(host, value);
        if (ending === "Escape") await host.key("Escape");
        else if (ending === "click-away") await clickAway(host);
        else if (ending === "tool switch") await host.command("tool.select");
        else if (ending === "tab switch") {
          await host.command("document.new");
          expect(host.activeTabId()).not.toBe(tab);
          await host.command(activateDocumentTabCommandId(tab));
          expect(host.activeTabId()).toBe(tab);
        } else {
          // Off the desktop runtime, Save downloads the file: captured here. The box stays open, and the file holds it
          // as the text it is.
          const saved: Blob[] = [];
          const urls = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
          const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
          Object.assign(URL, { createObjectURL: (blob: Blob) => { saved.push(blob); return "blob:saved"; }, revokeObjectURL: () => {} });
          try {
            await host.command("document.save");
            await host.flushFrames();
          } finally {
            Object.assign(URL, urls);
            anchorClick.mockRestore();
          }
          expect(saved).toHaveLength(1);
          expect(host.dirty()).toBe(false);
          expect(editor(host)).not.toBeNull();
          const file = openChemDraftPayload(await saved[0]!.text()).document!.pages[0]!.objects;
          expect(file.filter(object => object.type === "text").map(object => object.type === "text" && object.text)).toEqual([value]);
          expect(file.filter(object => object.type !== "text")).toEqual(outside);
          await clickAway(host);
        }
        expectStayedText(host, value, outside);
      } finally { await host.dispose(); }
    });
  });

  // A drag that comes back to the click's frame is still a drag-out (chosen rule: once the press crossed the drag
  // threshold, the box stays text), whether it is released at the press or cancelled with its editor left open. The
  // press is on a shape 4 px from c1, where a click's box converts (below).
  const shape = DRAG_OUT_SCENES[2]!;
  it.each(TYPED)("%s stays text after a drag-out released back at its press", async value => {
    const host = await mountSessionHost({ document: shape.document(), platform });
    try {
      const outside = drawingOutsideText(host);
      await pressAndDragOut(host, shape);
      await host.pointerToOwner("pointermove", shape.press, MOUSE);
      await host.pointerToOwner("pointerup", shape.press, MOUSE);
      await host.flushFrames();
      const expected = defaultBoxAt(shape.press);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      expect(onlyText(host).style.textBoxSizingMode).toBe("auto");
      await type(host, value);
      await host.command("tool.select");
      expectStayedText(host, value, outside);
    } finally { await host.dispose(); }
  });

  it.each(TYPED)("%s stays text after a drag-out cancelled with its editor left open", async value => {
    const host = await mountSessionHost({ document: shape.document(), platform });
    try {
      const outside = drawingOutsideText(host);
      await pressAndDragOut(host, shape);
      await host.pointerToOwner("pointercancel", shape.moves.at(-1)!, MOUSE);
      await host.flushFrames();
      const expected = defaultBoxAt(shape.press);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      expect(editor(host)).not.toBeNull();
      await type(host, value);
      await host.command("tool.select");
      expectStayedText(host, value, outside);
    } finally { await host.dispose(); }
  });
});

describe.each(SESSION_PLATFORMS)("a click-placed text box keeps main's conversion (%s)", platform => {
  it("OH typed in a box clicked onto a shape over a terminal atom relabels that atom", async () => {
    const scene = DRAG_OUT_SCENES[2]!;
    const host = await mountSessionHost({ document: scene.document(), platform });
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(scene.target(host), "pointerdown", scene.press, MOUSE);
      await host.pointerToOwner("pointerup", scene.press, MOUSE);
      await host.flushFrames();
      expect(onlyText(host).style.textBoxSizingMode).toBe("auto");
      await type(host, "OH");
      await host.command("tool.select");
      expect(editor(host)).toBeNull();
      expect(texts(host)).toEqual([]);
      const molecule = host.document().pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
      expect(molecule.atoms.find(atom => atom.id === "c1")).toMatchObject({ formalCharge: 0 });
      expect(molecule.atoms.find(atom => atom.id === "c1")!.element).not.toBe("C");
      expect(molecule.atoms.find(atom => atom.id === "c2")).toMatchObject({ element: "C", formalCharge: 0 });
      expect(host.status()).toBe("Converted “OH” to an atom label");
    } finally { await host.dispose(); }
  });
});

describe.each(SESSION_PLATFORMS)("a drag-out ends when its pointer is no longer the user's to drag with (%s)", platform => {
  const mount = () => mountSessionHost({ document: createPhase4Document("Drag-out lifecycle"), platform });
  const at = { x: 140, y: 160 };
  const far = { x: at.x + FOUR_INCHES, y: at.y + 30 };

  /** The box as the press placed it: today's default box, as after a click. */
  function expectPlacedBox(host: SessionHost) {
    const expected = defaultBoxAt(at);
    expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width, height: expected.height });
    expect(onlyText(host).style.textBoxSizingMode).toBe("auto");
  }

  /** Later moves (button down) and the release change nothing more, and the placement is still one Undo entry. */
  async function expectEnded(host: SessionHost, box: TextObject) {
    await host.pointerToOwner("pointermove", { x: at.x + 60, y: at.y + 10 }, MOUSE);
    await host.pointerToOwner("pointermove", far, MOUSE);
    await host.flushFrames();
    expect(onlyText(host)).toEqual(box);
    await host.pointerToOwner("pointerup", far, MOUSE);
    await host.flushFrames();
    expect(onlyText(host)).toEqual(box);
    expect(host.captures.owner(MOUSE)).toBeUndefined();
    if (editor(host)) await closeEditor(host);
    await host.historyStacks({ past: 1, future: 0 });
  }

  async function pressAndDrag(host: SessionHost) {
    await host.command("tool.text");
    host.separatePresses();
    await host.pointer(host.page(), "pointerdown", at, MOUSE);
    await host.pointerToOwner("pointermove", far, MOUSE);
    await host.flushFrames();
    expect(onlyText(host).width).toBe(FOUR_INCHES);
  }

  it("a press whose pointer cannot be captured is a click: no later move drags the box", async () => {
    const host = await mount();
    const page = host.page();
    Object.defineProperty(page, "setPointerCapture", { configurable: true, value: () => {
      throw new DOMException("No active pointer with the given id is found.", "NotFoundError");
    } });
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(page, "pointerdown", at, MOUSE);
      expectPlacedBox(host);
      const placed = onlyText(host);
      await expectEnded(host, placed);
    } finally {
      Reflect.deleteProperty(page, "setPointerCapture");
      await host.dispose();
    }
  });

  it("a lost capture ends a press before it drags, and cancels a drag-out under way", async () => {
    const host = await mount();
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", at, MOUSE);
      await host.loseCapture(MOUSE);
      expectPlacedBox(host);
      await expectEnded(host, onlyText(host));
    } finally { await host.dispose(); }

    const dragged = await mount();
    try {
      await pressAndDrag(dragged);
      await dragged.loseCapture(MOUSE);
      await dragged.flushFrames();
      expectPlacedBox(dragged);
      await expectEnded(dragged, onlyText(dragged));
    } finally { await dragged.dispose(); }
  });

  it("the window losing focus ends a press before it drags, and cancels a drag-out under way", async () => {
    const host = await mount();
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", at, MOUSE);
      await act(async () => { window.dispatchEvent(new Event("blur")); });
      expectPlacedBox(host);
      await expectEnded(host, onlyText(host));
    } finally { await host.dispose(); }

    const dragged = await mount();
    try {
      await pressAndDrag(dragged);
      await act(async () => { window.dispatchEvent(new Event("blur")); });
      await dragged.flushFrames();
      expectPlacedBox(dragged);
      expect(dragged.captures.owner(MOUSE)).toBeUndefined();
      await expectEnded(dragged, onlyText(dragged));
    } finally { await dragged.dispose(); }
  });

  it("Escape in the box cancels the drag-out with its editor", async () => {
    const host = await mount();
    try {
      await pressAndDrag(host);
      expect(window.document.activeElement).toBe(editor(host));
      await closeEditor(host);
      expectPlacedBox(host);
      expect(onlyText(host).text).toBe("Text");
      expect(host.captures.owner(MOUSE)).toBeUndefined();
      await expectEnded(host, onlyText(host));
    } finally { await host.dispose(); }
  });

  it("a move with no button down missed the release: the drag-out ends at its last frame", async () => {
    const host = await mount();
    try {
      await pressAndDrag(host);
      const dragged = onlyText(host);
      await host.pointerToOwner("pointermove", { x: at.x + 40, y: at.y + 5 }, MOUSE, { buttons: 0 });
      await host.flushFrames();
      expect(onlyText(host)).toEqual(dragged);
      expect(host.captures.owner(MOUSE)).toBeUndefined();
      await expectEnded(host, dragged);
      expect(onlyText(host)).toMatchObject({ x: at.x, y: at.y, width: FOUR_INCHES });
    } finally { await host.dispose(); }
  });

  it("a host with no pointer capture still drags the box out over the page", async () => {
    const host = await mount();
    const page = host.page();
    const methods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
    for (const method of methods) Object.defineProperty(page, method, { configurable: true, value: undefined });
    try {
      await drag(host, at, [{ x: at.x + 60, y: at.y + 10 }, far]);
      expect(onlyText(host)).toMatchObject({ x: at.x, y: at.y, width: FOUR_INCHES });
      expect(onlyText(host).style.textBoxSizingMode).toBe("fixed-width");
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally {
      for (const method of methods) Reflect.deleteProperty(page, method);
      await host.dispose();
    }
  });
});
