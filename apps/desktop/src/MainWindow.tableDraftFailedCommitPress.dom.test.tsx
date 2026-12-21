// @vitest-environment jsdom
// table-draft-press-failed-commit: a press outside an open table cell editor commits its draft first. When that
// commit fails (a validation error: here a cell longer than the schema allows, which only a programmatic value can
// type past the textarea's maxLength), the press must not go on to the canvas: the selection stays, the editor stays
// open with every typed character, and the failure message shows, as the marquee release already does when its
// commit fails. Before the fix the press selected the other object and the editor unmounted with the text.
// Events are real pointer events through the mounted main window, as in MainWindow.tableDraftLoss.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { applyPatches, TABLE_LIMITS, type ChemDraftDocument, type GraphicObject, type TableObject } from "@chemdraft/chem-core";
import { buildTableObject } from "@chemdraft/document-workflow-core";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import { mountSessionHost, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows", "linux"] as const;
const MOUSE = 1;
const CELL = { x: 120, y: 130 };
const BLANK = { x: 600, y: 520 };
/** One character past the cell limit: the commit's schema check refuses it. */
const TOO_LONG = "x".repeat(TABLE_LIMITS.maxCellCharacters + 1);

function tableDocument(): ChemDraftDocument {
  const ids = { next: 0 };
  const table = buildTableObject({ columns: [{ widthPx: 100 }, { widthPx: 110 }],
    rows: [["", ""], ["", ""]], style: { fontFamily: "Georgia", fontSizePx: 18 } },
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
