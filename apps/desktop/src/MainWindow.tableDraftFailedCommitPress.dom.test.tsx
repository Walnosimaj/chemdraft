// @vitest-environment jsdom
// table-draft-press-failed-commit: a press outside an open table cell editor commits its draft first. When that
// commit fails (a validation error: here a cell longer than the schema allows, which only a programmatic value can
// type past the textarea's maxLength), the press must not go on to the canvas: the selection stays, the editor stays
// open with every typed character, and the failure message shows, as the marquee release already does when its
// commit fails. Before the fix the press selected the other object and the editor unmounted with the text.
// The same holds for what follows such a press (round 2): its right-click (contextmenu) and double-click, which a
// browser still delivers after a cancelled pointerdown, and an Undo or Redo forwarded from a palette window while the
// drawing has history. Each finishes the draft first and does nothing more when that fails. The failures covered are a
// cell past its own limit and a short cell that takes the table past its table-wide limit (maxTableCharacters).
// Events are real pointer events through the mounted main window, as in MainWindow.tableDraftLoss.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { applyPatches, TABLE_LIMITS, type ChemDraftDocument, type GraphicObject, type TableObject } from "@chemdraft/chem-core";
import { buildTableObject } from "@chemdraft/document-workflow-core";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import { forceDocumentHistoryCommandId } from "./editHistoryRouting";
import { mountSessionHost, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows", "linux"] as const;
const MOUSE = 1;
const CELL = { x: 120, y: 130 };
const BLANK = { x: 600, y: 520 };
/** One character past the cell limit: the commit's schema check refuses it. */
const TOO_LONG = "x".repeat(TABLE_LIMITS.maxCellCharacters + 1);

/** The second column's cell of the first body row: another cell of the same table. */
const OTHER_CELL = { x: 235, y: 130 };
/** Characters the bulk table holds below its first body row (see `tableDocument`). */
const BULK = TABLE_LIMITS.maxTableCharacters - 3;
/** Short enough for any cell, long enough to take the bulk table past its table-wide limit. */
const SHORT = "Hello";

/**
 * The table and a graphic. `bulk`: rows below the first body row hold `BULK` characters in all, so the table can take
 * three more before its table-wide limit (maxTableCharacters) refuses it, whatever a single cell holds.
 */
function tableDocument(bulk = false): ChemDraftDocument {
  const ids = { next: 0 };
  const filler = bulk ? Array.from({ length: Math.ceil(BULK / TABLE_LIMITS.maxCellCharacters) }, (_, index) =>
    ["", "y".repeat(Math.min(TABLE_LIMITS.maxCellCharacters, BULK - index * TABLE_LIMITS.maxCellCharacters))]) : [];
  const table = buildTableObject({ columns: [{ widthPx: 100 }, { widthPx: 110 }],
    rows: [["", ""], ["", ""], ...filler], style: { fontFamily: "Georgia", fontSizePx: 18 } },
  { id: "table-test", x: 80, y: 90, newId: prefix => `${prefix}-${++ids.next}` }).object;
  const doc = insertNativeArtGraphicObject(createPhase4Document("Table drafts"), { x: 450, y: 200 }, "tool.art.rect");
  return applyPatches(doc, [{ op: "addObject", pageId: doc.pages[0].id, object: table },
    { op: "setSelection", pageId: doc.pages[0].id, objectIds: [table.id] }]);
}

function tableOf(host: SessionHost): TableObject {
  const table = host.document().pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the table.");
  return table;
}

function graphicOf(host: SessionHost): GraphicObject {
  const graphic = host.document().pages[0].objects.find(object => object.type === "graphic");
  if (!graphic || graphic.type !== "graphic") throw new Error("Expected the graphic.");
  return graphic;
}

function editor(host: SessionHost): HTMLTextAreaElement | null {
  return host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
}

async function type(host: SessionHost, text: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the table cell editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function hitTarget(host: SessionHost): Element {
  const hit = host.container.querySelector("[data-table-hit-target]");
  if (!hit) throw new Error("Expected the table hit target.");
  return hit;
}

/** Opens the first body cell with a real double-click and types into it, leaving the draft open. */
async function typeIntoCell(host: SessionHost, text: string) {
  const hit = hitTarget(host);
  for (const detail of [1, 2]) {
    await host.pointer(hit, "pointerdown", CELL, MOUSE, { detail });
    await host.pointerToOwner("pointerup", CELL, MOUSE, { detail });
  }
  await act(async () => {
    hit.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
      clientX: CELL.x, clientY: CELL.y }));
  });
  await type(host, text);
  expect(host.status()).toBe("Editing table cell");
  host.separatePresses();
}

/** The text of the first column's cell in row `row`. */
function cellText(host: SessionHost, row: number): string {
  return tableOf(host).rows[row].cells[0].text;
}

/** Holds a bare marquee on blank paper, opens the header cell with Enter and types; the release ends the draft. */
async function marqueeReleaseStatus(host: SessionHost, text: string): Promise<string> {
  await host.pointer(host.page(), "pointerdown", BLANK, MOUSE);
  await host.key("Enter");
  expect(host.status()).toBe("Editing table cell");
  await type(host, text);
  await host.pointerToOwner("pointerup", BLANK, MOUSE);
  await host.flushFrames();
  // The marquee release keeps a draft whose commit fails open, with its text, and says why.
  expect(editor(host)?.value).toBe(text);
  expect(cellText(host, 0)).toBe("");
  return host.status();
}

/** The press changed nothing: the same document and selection, no Undo entry, the editor open with all its text. */
async function expectDraftKept(host: SessionHost, before: ChemDraftDocument, text: string, failure: string) {
  expect(editor(host)).not.toBeNull();
  expect(editor(host)?.value).toBe(text);
  expect(host.document().pages).toEqual(before.pages);
  expect(host.document().selection.objectIds).toEqual(before.selection.objectIds);
  expect(cellText(host, 1)).toBe("");
  expect(host.status()).toBe(failure);
  await host.historyStacks({ past: 0, future: 0 });
}

describe.each(PLATFORMS)("a press whose table draft commit fails keeps the draft (%s)", platform => {
  const mount = () => mountSessionHost({ document: tableDocument(), platform });

  it("the marquee release with a failed commit names the validation error (the status the press must match)", async () => {
    const host = await mount();
    try {
      const status = await marqueeReleaseStatus(host, TOO_LONG);
      expect(status).toMatch(String(TABLE_LIMITS.maxCellCharacters));
      expect(host.document().selection.objectIds).toEqual([tableOf(host).id]);
    } finally { await host.dispose(); }
  });

  it("pressing another graphic: the selection stays on the table and the editor keeps its text", async () => {
    const reference = await mount();
    let failure: string;
    try { failure = await marqueeReleaseStatus(reference, TOO_LONG); } finally { await reference.dispose(); }

    const host = await mount();
    try {
      await typeIntoCell(host, TOO_LONG);
      const before = host.document();
      expect(before.selection.objectIds).toEqual([tableOf(host).id]);
      const graphic = graphicOf(host);
      const center = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };
      await host.pointer(host.objectElement(graphic.id), "pointerdown", center, MOUSE);
      await host.pointerToOwner("pointerup", center, MOUSE);
      await host.flushFrames();
      await expectDraftKept(host, before, TOO_LONG, failure);
      expect(host.captures.owner(MOUSE)).toBeUndefined();

      // The kept draft is still a live editor: shortened to a valid text, the next press commits it once.
      await type(host, "Hello");
      await host.pointer(host.objectElement(graphic.id), "pointerdown", center, MOUSE);
      await host.pointerToOwner("pointerup", center, MOUSE);
      await host.flushFrames();
      expect(editor(host)).toBeNull();
      expect(cellText(host, 1)).toBe("Hello");
      expect(host.document().selection.objectIds).toEqual([graphic.id]);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("pressing blank paper: no marquee starts, the selection stays, the editor keeps its text", async () => {
    const reference = await mount();
    let failure: string;
    try { failure = await marqueeReleaseStatus(reference, TOO_LONG); } finally { await reference.dispose(); }

    const host = await mount();
    try {
      await typeIntoCell(host, TOO_LONG);
      const before = host.document();
      await host.pointer(host.page(), "pointerdown", BLANK, MOUSE);
      expect(host.captures.owner(MOUSE)).toBeUndefined();
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      await expectDraftKept(host, before, TOO_LONG, failure);
    } finally { await host.dispose(); }
  });
});

/** The editor's cell: its row and column ids. */
function editorCell(host: SessionHost): { row: string | null; column: string | null } {
  const cell = host.container.querySelector("[data-table-cell-editor]");
  return { row: cell?.getAttribute("data-row-id") ?? null, column: cell?.getAttribute("data-column-id") ?? null };
}

/**
 * A right-click with the mouse, in the platform's order: macOS sends contextmenu after the press, Windows and Linux
 * after the release. The press is cancelled by the failed commit; the contextmenu still arrives.
 */
async function rightClick(host: SessionHost, target: Element, point: { x: number; y: number }) {
  const send = async (type: "pointerdown" | "pointerup" | "contextmenu") => {
    await act(async () => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 2,
        buttons: type === "pointerdown" ? 2 : 0, clientX: point.x, clientY: point.y });
      if (type !== "contextmenu") {
        Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: MOUSE }, pointerType: { value: "mouse" } });
      }
      (type === "pointerup" ? host.page() : target).dispatchEvent(event);
    });
  };
  await send("pointerdown");
  if (host.platform === "macos") await send("contextmenu");
  await send("pointerup");
  if (host.platform !== "macos") await send("contextmenu");
  await host.flushFrames();
}

/** A double-click with the mouse: two presses, then dblclick, as a browser sends it. */
async function doubleClick(host: SessionHost, target: Element, point: { x: number; y: number }) {
  for (const detail of [1, 2]) {
    await host.pointer(target, "pointerdown", point, MOUSE, { detail });
    await host.pointerToOwner("pointerup", point, MOUSE, { detail });
  }
  await act(async () => {
    target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
      clientX: point.x, clientY: point.y }));
  });
  await host.flushFrames();
}

/** What the failed commit says, from the marquee release that already keeps such a draft (`marqueeReleaseStatus`). */
async function failureStatus(bulk: boolean, text: string): Promise<string> {
  const reference = await mountSessionHost({ document: tableDocument(bulk), platform: "linux" });
  try { return await marqueeReleaseStatus(reference, text); } finally { await reference.dispose(); }
}

const FAILURES = [
  { name: "a cell past its own limit", bulk: false, text: TOO_LONG },
  { name: "a short cell past the table-wide limit", bulk: true, text: SHORT }
] as const;

describe.each(PLATFORMS)("what follows a press whose table draft commit failed keeps the draft (%s)", platform => {
  describe.each(FAILURES)("$name", ({ bulk, text }) => {
    const mount = () => mountSessionHost({ document: tableDocument(bulk), platform });

    it("the press on another graphic is refused with the commit's own message", async () => {
      const failure = await failureStatus(bulk, text);
      if (bulk) expect(failure).toMatch(`maxTableCharacters is ${TABLE_LIMITS.maxTableCharacters}`);
      const host = await mount();
      try {
        await typeIntoCell(host, text);
        const before = host.document();
        const graphic = graphicOf(host);
        const center = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };
        await host.pointer(host.objectElement(graphic.id), "pointerdown", center, MOUSE);
        await host.pointerToOwner("pointerup", center, MOUSE);
        await host.flushFrames();
        await expectDraftKept(host, before, text, failure);
      } finally { await host.dispose(); }
    });

    it("its right-click on another graphic selects nothing, opens no menu and keeps the editor", async () => {
      const failure = await failureStatus(bulk, text);
      const host = await mount();
      try {
        await typeIntoCell(host, text);
        const before = host.document();
        const cell = editorCell(host);
        const graphic = graphicOf(host);
        const center = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };
        await rightClick(host, host.objectElement(graphic.id), center);
        expect(host.container.querySelector("[role='menu']")).toBeNull();
        expect(editorCell(host)).toEqual(cell);
        await expectDraftKept(host, before, text, failure);

        // Shortened to a valid text, the next right-click commits it once and opens the graphic's menu.
        await type(host, "Hi");
        await rightClick(host, host.objectElement(graphic.id), center);
        expect(editor(host)).toBeNull();
        expect(cellText(host, 1)).toBe("Hi");
        expect(host.document().selection.objectIds).toEqual([graphic.id]);
        expect(host.container.querySelector("[role='menu']")).not.toBeNull();
      } finally { await host.dispose(); }
    });

    it("its double-click on another cell opens no other editor and keeps the draft", async () => {
      const failure = await failureStatus(bulk, text);
      const host = await mount();
      try {
        await typeIntoCell(host, text);
        const before = host.document();
        const cell = editorCell(host);
        await doubleClick(host, hitTarget(host), OTHER_CELL);
        expect(editorCell(host)).toEqual(cell);
        await expectDraftKept(host, before, text, failure);
      } finally { await host.dispose(); }
    });
  });

  // An Undo or Redo forwarded from a palette window goes to document history whatever this window's focus. History
  // must not move under a draft that cannot finish: the editor stays with its text and the message shows.
  describe("an Undo or Redo forwarded from a palette window", () => {
    const mount = () => mountSessionHost({ document: tableDocument(), platform });

    /** Opens the first body cell, types `first` and commits it with a press on blank paper: one Undo entry. */
    async function commitCell(host: SessionHost, first: string) {
      await typeIntoCell(host, first);
      await host.pointer(host.page(), "pointerdown", BLANK, MOUSE);
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      expect(editor(host)).toBeNull();
      expect(cellText(host, 1)).toBe(first);
    }

    it("Undo with history leaves the failed draft open and history where it was", async () => {
      const failure = await failureStatus(false, TOO_LONG);
      const host = await mount();
      try {
        await commitCell(host, "Hi");
        await typeIntoCell(host, TOO_LONG);
        const before = host.document();
        expect(host.canUndo()).toBe(true);
        await host.command(forceDocumentHistoryCommandId("edit.undo"));
        await host.flushFrames();
        expect(editor(host)?.value).toBe(TOO_LONG);
        expect(host.document()).toBe(before);
        expect(cellText(host, 1)).toBe("Hi");
        expect(host.status()).toBe(failure);

        // A valid draft is finished first (its own Undo entry), and the forwarded Undo then takes that entry back.
        await type(host, "Hey");
        await host.command(forceDocumentHistoryCommandId("edit.undo"));
        await host.flushFrames();
        expect(editor(host)).toBeNull();
        expect(cellText(host, 1)).toBe("Hi");
        await host.command(forceDocumentHistoryCommandId("edit.redo"));
        expect(cellText(host, 1)).toBe("Hey");
        await host.historyStacks({ past: 2, future: 0 });
      } finally { await host.dispose(); }
    });

    it("Redo with history leaves the failed draft open and history where it was", async () => {
      const failure = await failureStatus(false, TOO_LONG);
      const host = await mount();
      try {
        await commitCell(host, "Hi");
        await host.command("edit.undo");
        expect(cellText(host, 1)).toBe("");
        await typeIntoCell(host, TOO_LONG);
        const before = host.document();
        expect(host.canRedo()).toBe(true);
        await host.command(forceDocumentHistoryCommandId("edit.redo"));
        await host.flushFrames();
        expect(editor(host)?.value).toBe(TOO_LONG);
        expect(host.document()).toBe(before);
        expect(cellText(host, 1)).toBe("");
        expect(host.status()).toBe(failure);
        expect(host.canRedo()).toBe(true);
      } finally { await host.dispose(); }
    });
  });
});
