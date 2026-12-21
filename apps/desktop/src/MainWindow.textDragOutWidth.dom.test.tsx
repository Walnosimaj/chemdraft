// @vitest-environment jsdom
// text-tool-drag-box-ignored: with the Text tool, dragging out a box about 4 inches wide was ignored, and the press left
// a small default "Text" box at the drag start. The dragged rectangle now sets the new box's position (its top-left
// corner) and its wrap width, through the same fixed-width frame an edge drag of the box sets (`textBoxSizingMode`
// "fixed-width"), so the box wraps at that width. A plain click, below the drag threshold, still places today's
// default box. The box, its frame and its typing are one Undo entry. Real pointer events through the mounted main
// window (sessionDrivers), on every platform.
//
// Round 2 (review): the box's typed-element conversion keeps one anchor for the whole gesture, the press point, so a
// rectangle whose corner lands on a carbon the press never touched never relabels it, whether the typing comes before
// or after the release (text-drag-out-relabels-untouched-atom). And the drag-out ends whenever its pointer is no
// longer the user's to drag with: a capture that fails (the press is a click), a lost capture, the window losing
// focus and Escape in the box (all cancel it: the box as its press placed it), and a move with no button down after
// a missed release (it ends at its last frame). A host with no pointer capture at all still drags over the page.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import { applyChargeToolAtPoint, createPhase4Document, insertNativeTextObject } from "./documentWorkflow";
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

/** A C–C bond, c1 at (300, 300) and c2 to its right: the only chemistry on the page. */
function bondDocument(): ChemDraftDocument {
  const start = createPhase4Document("Drag-out beside a carbon");
  const molecule: MoleculeObject = {
    id: "cc", type: "molecule", x: 290, y: 290, width: 60, height: 20, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "c1", element: "C", x: 300, y: 300, formalCharge: 0 },
      { id: "c2", element: "C", x: 340, y: 300, formalCharge: 0 }
    ],
    bonds: [{ id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" }]
  };
  return applyPatches(start, [{ op: "addObject", pageId: start.pages[0].id, object: molecule }]);
}

/** Every atom on the page, by molecule, as element and charge: the drawing's chemistry. */
function chemistry(host: SessionHost) {
  return host.document().pages[0].objects.flatMap(object => object.type === "molecule"
    ? [object.atoms.map(atom => ({ id: atom.id, element: atom.element, formalCharge: atom.formalCharge }))] : []);
}

function carbon(host: SessionHost) {
  const molecule = host.document().pages[0].objects.find(object => object.id === "cc");
  if (molecule?.type !== "molecule") throw new Error("Expected the C–C bond.");
  return molecule.atoms.find(atom => atom.id === "c1")!;
}

describe.each(SESSION_PLATFORMS)("a dragged-out box converts at its press, never at an atom it covers (%s)", platform => {
  /** Pressed on blank paper 80 px below c1, dragged up and right: the box's top-left corner lands exactly on c1. */
  const press = { x: 300, y: 380 };
  const corner = { x: 600, y: 300 };

  async function dragOutAndTypeN(order: "release-then-type" | "type-then-release") {
    const host = await mountSessionHost({ document: bondDocument(), platform });
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", press, MOUSE);
      expect(texts(host)).toHaveLength(1);
      await host.pointerToOwner("pointermove", { x: 450, y: 340 }, MOUSE);
      await host.pointerToOwner("pointermove", corner, MOUSE);
      await host.flushFrames();
      expect(onlyText(host)).toMatchObject({ x: carbon(host).x, y: carbon(host).y });
      if (order === "release-then-type") {
        await host.pointerToOwner("pointerup", corner, MOUSE);
        await type(host, "N");
      } else {
        await type(host, "N");
        await host.pointerToOwner("pointerup", corner, MOUSE);
      }
      await host.flushFrames();
      // Leaving the box (a tool switch) finishes it, and the typed element converts.
      await host.command("tool.select");
      expect(editor(host)).toBeNull();
      return chemistry(host);
    } finally { await host.dispose(); }
  }

  it("typing N after the release leaves the covered carbon a carbon", async () => {
    const after = await dragOutAndTypeN("release-then-type");
    expect(after[0]?.find(atom => atom.id === "c1")).toMatchObject({ element: "C", formalCharge: 0 });
  });

  it("the chemistry is the same whichever comes first, the typing or the release", async () => {
    const before = await dragOutAndTypeN("type-then-release");
    const after = await dragOutAndTypeN("release-then-type");
    expect(before[0]?.find(atom => atom.id === "c1")).toMatchObject({ element: "C", formalCharge: 0 });
    // The typed N still converts, at the press: a new N atom of its own, not a relabelled carbon.
    expect(before.flat().filter(atom => atom.element === "N")).toHaveLength(1);
    expect(after).toEqual(before);
  });
});

// Round 3 (review): a stand-alone ion ("Zn2+" with no atom in reach) was still made at the box's centre, and a release
// farther out than the last move gives a larger box when it comes before the typing than when it comes after (the typing
// ends the drag-out at the last move's frame). A loose + sign beside the larger box's centre then refused the ion in one
// order and not in the other. Every conversion of a dragged-out box now uses the press point.
describe.each(SESSION_PLATFORMS)("a dragged-out box's ion is made at its press, whichever comes first (%s)", platform => {
  const press = { x: 100, y: 600 };
  const lastMove = { x: 300, y: 560 };
  /** Farther out than the last move: the release-first box spans 100–700, the type-first one 100–300. */
  const release = { x: 700, y: 560 };
  /** A loose + sign 18 px above where the release-first box's centre lies, far from the press and the smaller box. */
  const signCenter = { x: 400, y: 556 };

  function looseSignDocument(): ChemDraftDocument {
    const placed = applyChargeToolAtPoint(createPhase4Document("Ion beside a loose sign"), 1, { x: 700, y: 80 });
    const plus = placed.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
    return applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
      x: signCenter.x - plus.width / 2, y: signCenter.y - plus.height / 2, anchor: { kind: "point", point: signCenter },
      atomAssociation: undefined
    } }], { now: phase4Timestamp });
  }

  function ions(host: SessionHost) {
    return host.document().pages[0].objects.flatMap(object => object.type === "molecule"
      ? object.atoms.map(atom => ({ element: atom.element, formalCharge: atom.formalCharge, x: atom.x, y: atom.y })) : []);
  }

  function sign(host: SessionHost) {
    const mark = host.document().pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark");
    return { anchor: mark?.anchor.kind, atomAssociation: mark?.atomAssociation, x: mark?.x, y: mark?.y };
  }

  async function dragOutAndTypeZinc(order: "release-then-type" | "type-then-release") {
    const host = await mountSessionHost({ document: looseSignDocument(), platform });
    try {
      await host.command("tool.text");
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", press, MOUSE);
      await host.pointerToOwner("pointermove", { x: 200, y: 580 }, MOUSE);
      await host.pointerToOwner("pointermove", lastMove, MOUSE);
      await host.flushFrames();
      if (order === "release-then-type") {
        await host.pointerToOwner("pointerup", release, MOUSE);
        await host.flushFrames();
        expect(onlyText(host)).toMatchObject({ x: press.x, width: release.x - press.x });
        await type(host, "Zn2+");
      } else {
        await type(host, "Zn2+");
        await host.pointerToOwner("pointerup", release, MOUSE);
        await host.flushFrames();
        expect(onlyText(host)).toMatchObject({ x: press.x, width: lastMove.x - press.x });
      }
      // Leaving the box (a tool switch) finishes it, and the typed ion converts.
      await host.command("tool.select");
      expect(editor(host)).toBeNull();
      return { ions: ions(host), texts: texts(host).length, sign: sign(host), status: host.status() };
    } finally { await host.dispose(); }
  }

  it("Zn2+ becomes the same ion, at the press, with the loose sign left loose, whether the release or the typing comes first", async () => {
    const typedFirst = await dragOutAndTypeZinc("type-then-release");
    const releasedFirst = await dragOutAndTypeZinc("release-then-type");
    expect(typedFirst.texts).toBe(0);
    expect(typedFirst.ions).toEqual([{ element: "Zn", formalCharge: 2, x: press.x, y: press.y }]);
    expect(typedFirst.sign).toMatchObject({ anchor: "point", atomAssociation: undefined });
    expect(releasedFirst).toEqual(typedFirst);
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
