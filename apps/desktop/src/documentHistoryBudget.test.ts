import { describe, expect, it } from "vitest";
import { createEmptyDocument, type ChemDraftDocument, type DocumentHistory, type DocumentObject } from "@chemdraft/chem-core";
import {
  DOCUMENT_HISTORY_LIMIT,
  DOCUMENT_HISTORY_MIN_STEPS,
  boundedHistoryPast,
  documentHistoryWeight,
  exclusiveHistoryWeight,
  recordHistoryEntry
} from "./documentHistoryBudget";

function documentWithMolecules(count: number, atomsEach = 2): ChemDraftDocument {
  const document = createEmptyDocument({ title: "t", now: "2026-09-26T00:00:00.000Z" });
  const objects: DocumentObject[] = Array.from({ length: count }, (_, index) => ({
    id: `m${index}`,
    type: "molecule",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    rotation: 0,
    style: {},
    structure: "",
    atoms: Array.from({ length: atomsEach }, (_, atom) => ({ id: `a${atom}`, element: "C", x: atom * 14, y: 0, formalCharge: 0 })),
    bonds: atomsEach > 1 ? [{ id: "b1", fromAtomId: "a0", toAtomId: "a1", order: "single" }] : []
  }) as DocumentObject);
  return { ...document, pages: [{ ...document.pages[0]!, objects }] };
}

describe("undo history budget", () => {
  it("weighs a document by its objects, atoms, and bonds", () => {
    expect(documentHistoryWeight(documentWithMolecules(3))).toBe(3 * (1 + 2 + 1));
  });

  it("keeps the full step limit for ordinary drawings", () => {
    const small = documentWithMolecules(5);
    const past = Array.from({ length: 150 }, () => ({ ...small }));
    const kept = boundedHistoryPast(past);
    expect(kept).toHaveLength(DOCUMENT_HISTORY_LIMIT);
    expect(kept[kept.length - 1]).toBe(past[past.length - 1]);
  });

  it("drops the oldest steps of a huge drawing whose snapshots share nothing", () => {
    // Every step rewrote every object (a rotate of everything): nothing is shared.
    const past = Array.from({ length: 60 }, () => documentWithMolecules(5000));
    const kept = boundedHistoryPast(past);
    expect(kept.length).toBeLessThan(60);
    expect(kept.length).toBeGreaterThanOrEqual(DOCUMENT_HISTORY_MIN_STEPS);
    expect(kept[kept.length - 1]).toBe(past[past.length - 1]);
    const weight = kept.reduce((sum, entry) => sum + documentHistoryWeight(entry), 0);
    expect(weight).toBeLessThanOrEqual(450_000);
  });

  it("counts objects shared between snapshots once, so small edits to a huge drawing keep every step", () => {
    // What structural sharing produces: each step replaces one object and shares the rest.
    const first = documentWithMolecules(5000);
    const past: ChemDraftDocument[] = [first];
    for (let step = 1; step < 60; step += 1) {
      const previous = past[past.length - 1]!;
      const objects = [...previous.pages[0]!.objects];
      objects[step] = { ...objects[step]!, x: step };
      past.push({ ...previous, pages: [{ ...previous.pages[0]!, objects }] });
    }
    expect(exclusiveHistoryWeight(past[0]!, past[1]!)).toBe(documentHistoryWeight(documentWithMolecules(1)));
    expect(boundedHistoryPast(past)).toHaveLength(60);
  });

  it("keeps every small edit of a drawing heavier than the whole budget, given the present", () => {
    // 5,000 molecules of 100 atoms and one bond: 510,000 units, over the 450,000 budget on its own.
    const first = documentWithMolecules(5000, 100);
    expect(documentHistoryWeight(first)).toBeGreaterThan(450_000);
    const snapshots: ChemDraftDocument[] = [first];
    for (let step = 1; step <= 30; step += 1) {
      const previous = snapshots[snapshots.length - 1]!;
      const objects = [...previous.pages[0]!.objects];
      objects[step] = { ...objects[step]!, x: step };
      snapshots.push({ ...previous, pages: [{ ...previous.pages[0]!, objects }] });
    }
    const present = snapshots.pop()!;
    expect(boundedHistoryPast(snapshots, present)).toHaveLength(30);
    // Without the present, the newest entry is charged in full and only the floor survives.
    expect(boundedHistoryPast(snapshots)).toHaveLength(DOCUMENT_HISTORY_MIN_STEPS);
  });

  it("always keeps a few undo steps, however large the drawing", () => {
    // Two of these already exceed the budget; the floor still keeps five.
    const past = Array.from({ length: 7 }, () => documentWithMolecules(1, 200_000));
    expect(boundedHistoryPast(past)).toHaveLength(DOCUMENT_HISTORY_MIN_STEPS);
  });
});

/** A document that shares no drawable object with `document`: the budget counts sharing by object reference. */
function copy(document: ChemDraftDocument): ChemDraftDocument {
  return {
    ...document,
    pages: document.pages.map(page => ({ ...page, objects: page.objects.map(object => ({ ...object })) }))
  };
}

/** The expression every undo site wrote by hand before the recorder existed. */
function inlineRecord(history: DocumentHistory, entry: ChemDraftDocument, present: ChemDraftDocument): DocumentHistory {
  return { past: boundedHistoryPast([...history.past, entry], present), present, future: [] };
}

function expectSameAsInline(history: DocumentHistory, entry: ChemDraftDocument, present: ChemDraftDocument): DocumentHistory {
  const recorded = recordHistoryEntry(history, entry, present);
  const old = inlineRecord(history, entry, present);
  expect(recorded.past).toHaveLength(old.past.length);
  old.past.forEach((document, index) => expect(recorded.past[index]).toBe(document));
  expect(recorded.present).toBe(old.present);
  expect(recorded.future).toEqual([]);
  return recorded;
}

describe("recordHistoryEntry", () => {
  it("appends the entry, makes the new present and drops redo, leaving the input history alone", () => {
    const [a, b, c, d, e, x, n] = Array.from({ length: 7 }, () => documentWithMolecules(1));
    const h: DocumentHistory = { past: [a!, b!], present: c!, future: [d!, e!] };
    const pastBefore = h.past;
    const futureBefore = h.future;
    const presentBefore = h.present;
    const pastCopy = [...h.past];
    const futureCopy = [...h.future];
    const recorded = expectSameAsInline(h, x!, n!);
    expect(recorded.past).toEqual([a, b, x]);
    expect(recorded.past[0]).toBe(a);
    expect(recorded.past[1]).toBe(b);
    expect(recorded.past[2]).toBe(x);
    expect(recorded.present).toBe(n);
    expect(recorded.future).toEqual([]);
    expect(h.past).toBe(pastBefore);
    expect(h.future).toBe(futureBefore);
    expect(h.present).toBe(presentBefore);
    expect(h.past).toHaveLength(pastCopy.length);
    expect(h.future).toHaveLength(futureCopy.length);
    pastCopy.forEach((document, index) => expect(h.past[index]).toBe(document));
    futureCopy.forEach((document, index) => expect(h.future[index]).toBe(document));
    expect(recorded.past).not.toBe(h.past);
    expect(recorded.future).not.toBe(h.future);
  });

  it("returns a different future array on every call", () => {
    const [a, c, x, n] = Array.from({ length: 4 }, () => documentWithMolecules(1));
    const h: DocumentHistory = { past: [a!], present: c!, future: [] };
    const first = expectSameAsInline(h, x!, n!);
    const second = expectSameAsInline(h, x!, n!);
    expect(first.future).not.toBe(second.future);
    expect(first.future).not.toBe(h.future);
    expect(first.past).not.toBe(second.past);
  });

  it("keeps 100 entries at the limit and drops the oldest", () => {
    const small = documentWithMolecules(5);
    const h: DocumentHistory = {
      past: Array.from({ length: DOCUMENT_HISTORY_LIMIT }, () => ({ ...small })),
      present: { ...small },
      future: []
    };
    const entry = { ...small };
    const recorded = expectSameAsInline(h, entry, { ...small });
    expect(recorded.past).toHaveLength(100);
    expect(recorded.past[0]).toBe(h.past[1]);
    expect(recorded.past[99]).toBe(entry);
  });

  it("drops the oldest entries once the retained weight passes the budget", () => {
    const base = documentWithMolecules(1, 50_000);
    const h: DocumentHistory = { past: Array.from({ length: 11 }, () => copy(base)), present: copy(base), future: [] };
    const entry = copy(base);
    const recorded = expectSameAsInline(h, entry, copy(base));
    expect(recorded.past).toHaveLength(8);
    expect(recorded.past[0]).toBe(h.past[4]);
    expect(recorded.past[7]).toBe(entry);
  });

  it("weighs the new entry against the present it is given", () => {
    const first = documentWithMolecules(5000, 100);
    const snapshots: ChemDraftDocument[] = [first];
    for (let step = 1; step <= 30; step += 1) {
      const previous = snapshots[snapshots.length - 1]!;
      const objects = [...previous.pages[0]!.objects];
      objects[step] = { ...objects[step]!, x: step };
      snapshots.push({ ...previous, pages: [{ ...previous.pages[0]!, objects }] });
    }
    const h: DocumentHistory = { past: snapshots.slice(0, 29), present: copy(snapshots[29]!), future: [] };
    const recorded = expectSameAsInline(h, snapshots[29]!, snapshots[30]!);
    expect(recorded.past).toHaveLength(30);
    expect(recorded.past[29]).toBe(snapshots[29]);
  });

  it("keeps the floor of five entries however heavy they are", () => {
    const base = documentWithMolecules(1, 100_000);
    const h: DocumentHistory = { past: Array.from({ length: 6 }, () => copy(base)), present: copy(base), future: [] };
    const entry = copy(base);
    const recorded = expectSameAsInline(h, entry, copy(base));
    expect(recorded.past).toHaveLength(5);
    expect(recorded.past[recorded.past.length - 1]).toBe(entry);
  });
});
