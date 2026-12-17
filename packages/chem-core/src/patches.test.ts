import { describe, expect, it, vi } from "vitest";
import {
  admitParsedDocument,
  adoptDerivedDocument,
  applyPatch,
  applyPatches,
  BatchDocumentPatchSchema,
  DocumentPatchError,
  isEngineDocument,
  toEngineDocument
} from "./patches";
import { createEmptyDocument, deserializeDocument } from "./document";
import { applyPatchWithHistory, createDocumentHistory, redo, undo } from "./history";
import { GraphicObjectSchema, type ChemDraftDocument, type DocumentObject, type GraphicObject, type ReactionObject } from "./schemas";
import { createImageGraphicObject } from "./image";
import { hasObjectIdentity, objectIdentity } from "./objectIdentity";

const now = "2026-09-26T00:00:00.000Z";

function textObject(id: string, x: number): DocumentObject {
  return { id, type: "text", x, y: 0, width: 10, height: 10, rotation: 0, style: {}, text: id, spans: [] } as DocumentObject;
}

function documentWith(count: number): ChemDraftDocument {
  const base = createEmptyDocument({ title: "t", now });
  const page = base.pages[0]!;
  return applyPatches(
    base,
    Array.from({ length: count }, (_, index) => ({ op: "addObject" as const, pageId: page.id, object: textObject(`t${index}`, index) })),
    { now }
  );
}

describe("patch engine structural sharing", () => {
  it.each(["single", "batch", "annotation", "graph transfer"] as const)(
    "prunes only deleted group members on %s removal", mode => {
      const empty = createEmptyDocument({ now });
      const pageId = empty.pages[0].id;
      const removed: DocumentObject = mode === "annotation"
        ? { id: "child", type: "annotation", message: "Note", targetObjectIds: [],
          x: 0, y: 0, width: 10, height: 10, rotation: 0, style: {} }
        : textObject("child", 0);
      const sibling = textObject("sibling", 20);
      const group: DocumentObject = { id: "group", type: "group", childObjectIds: [removed.id, sibling.id, "already-missing"],
        x: 0, y: 0, width: 30, height: 10, rotation: 0, style: {} };
      const emptyGroup: DocumentObject = { ...group, id: "newly-empty", childObjectIds: [removed.id] };
      const unrelatedGroup: DocumentObject = { ...group, id: "unrelated", childObjectIds: ["preexisting-dangling"] };
      const before = applyPatches(empty, [removed, sibling, group, emptyGroup, unrelatedGroup].map(object => ({
        op: "addObject", pageId, object
      })), { now });
      const remove = { op: "removeObject", objectId: removed.id } as const;
      const next = mode === "batch" ? applyPatches(before, [remove, { op: "removeObject", objectId: sibling.id }], { now })
        : applyPatch(before, mode === "annotation" ? { op: "removeAnnotation", annotationId: removed.id } : remove,
          { now, preserveRepeatUnitBrackets: mode === "graph transfer" });
      expect(next.pages[0].objects).toEqual([
        ...(mode === "batch" ? [] : [sibling]),
        { ...group, childObjectIds: mode === "batch" ? ["already-missing"] : [sibling.id, "already-missing"] },
        unrelatedGroup
      ]);
      expect(next.pages[0].objects.at(-1)).toBe(before.pages[0].objects.at(-1));
    }
  );

  it.each(["single", "batch"])("prunes shared reaction references on %s removal and restores exact snapshots on undo", mode => {
    const empty = createEmptyDocument({ now });
    const pageId = empty.pages[0].id;
    const molecule = (id: string): DocumentObject => ({
      id, type: "molecule", x: 0, y: 0, width: 10, height: 10, rotation: 0, style: {},
      structureFormat: "smiles", structure: "C", atoms: [{ id: "a", element: "C", x: 0, y: 0, formalCharge: 0 }],
      bonds: [], superatoms: [], rGroups: []
    });
    const reaction = (id: string, sharedRole: "reactant" | "product"): ReactionObject => ({
      id, type: "reaction", x: 0, y: 0, width: 50, height: 10, rotation: 0, style: {}, mappingState: "absent",
      components: [{ objectId: "shared", role: sharedRole }, { objectId: "other", role: "agent" }],
      conditionsTextObjectIds: ["conditions", "keep-text"], arrowObjectIds: ["arrow", "keep-arrow"],
      plusObjectIds: ["plus", "keep-plus"],
      compatibility: { warnings: [], unknown: {
        cdxmlStepReferences: {
          ReactionStepReactants: ["shared", "other"],
          ReactionStepObjectsAboveArrow: ["conditions", "keep-text"],
          ReactionStepArrows: ["arrow", "keep-arrow"], ReactionStepPlusses: ["plus", "keep-plus"],
          opaque: "preserved"
        },
        unrelated: { retained: true }
      } }
    });
    const arrow = (id: string): DocumentObject => ({
      id, type: "reaction-arrow", x: 0, y: 0, width: 20, height: 1, rotation: 0, style: {},
      arrowKind: "forward", start: { kind: "point", point: { x: 0, y: 0 } },
      end: { kind: "point", point: { x: 20, y: 0 } }, labels: []
    });
    const before = applyPatches(empty, [
      ...[molecule("shared"), molecule("other"), textObject("conditions", 0), textObject("keep-text", 0),
        arrow("arrow"), arrow("keep-arrow"), textObject("plus", 0), textObject("keep-plus", 0),
        reaction("r1", "product"), reaction("r2", "reactant"),
        { ...reaction("unrelated", "reactant"), components: [], conditionsTextObjectIds: [], arrowObjectIds: [], plusObjectIds: [],
          compatibility: { warnings: [], unknown: { cdxmlStepReferences: { ReactionStepReactants: ["other"] } } } },
        { ...reaction("metadata-only", "reactant"), components: [], conditionsTextObjectIds: [], arrowObjectIds: [], plusObjectIds: [] }
      ].map(object => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection", pageId, objectIds: ["shared", "conditions", "arrow", "plus"] }
    ], { now });
    const snapshot = JSON.parse(JSON.stringify(before)) as ChemDraftDocument;
    const removals = (mode === "single" ? ["shared"] : ["shared", "conditions", "arrow", "plus"])
      .map(objectId => ({ op: "removeObject" as const, objectId }));
    const history = applyPatchWithHistory(createDocumentHistory(before), mode === "single" ? removals[0]!
      : { op: "batch", patches: removals }, { now });
    const after = history.present;
    const steps = after.pages[0].objects.filter((object): object is ReactionObject => object.type === "reaction");
    expect(steps).toHaveLength(4);
    for (const step of steps.slice(0, 2)) {
      expect(step.components).toEqual([{ objectId: "other", role: "agent" }]);
      expect(step.conditionsTextObjectIds).toEqual(mode === "single" ? ["conditions", "keep-text"] : ["keep-text"]);
      expect(step.arrowObjectIds).toEqual(mode === "single" ? ["arrow", "keep-arrow"] : ["keep-arrow"]);
      expect(step.plusObjectIds).toEqual(mode === "single" ? ["plus", "keep-plus"] : ["keep-plus"]);
    }
    for (const step of [steps[0]!, steps[1]!, steps[3]!]) {
      expect(step.compatibility!.unknown).toEqual({
        cdxmlStepReferences: {
          ReactionStepReactants: ["other"],
          ReactionStepObjectsAboveArrow: mode === "single" ? ["conditions", "keep-text"] : ["keep-text"],
          ReactionStepArrows: mode === "single" ? ["arrow", "keep-arrow"] : ["keep-arrow"],
          ReactionStepPlusses: mode === "single" ? ["plus", "keep-plus"] : ["keep-plus"],
          opaque: "preserved"
        },
        unrelated: { retained: true }
      });
    }
    expect(steps[2]).toBe(before.pages[0].objects.at(-2));
    expect(before).toEqual(snapshot);
    expect(undo(history).present).toEqual(snapshot);
    expect(redo(undo(history)).present).toEqual(after);
    const sequential = removals.reduce((document, patch) => applyPatch(document, patch, { now }), before);
    expect(after).toEqual(sequential);
  });

  it("applies a batch sequentially and atomically, including on an engine document", () => {
    const before = documentWith(2);
    const after = applyPatch(before, { op: "batch", patches: [
      { op: "addObject", pageId: before.pages[0]!.id, object: textObject("new", 0) },
      { op: "updateObject", objectId: "new", changes: { x: 90 } },
      { op: "removeObject", objectId: "t1" }
    ] }, { now });
    expect(after.pages[0]!.objects.map(({ id, x }) => ({ id, x }))).toEqual([
      { id: "t0", x: 0 }, { id: "new", x: 90 }
    ]);
    expect(() => applyPatch(before, { op: "batch", patches: [
      { op: "moveObject", objectId: "t0", x: 99, y: 99 },
      { op: "removeObject", objectId: "missing" }
    ] }, { now })).toThrow(/missing/);
    expect(before.pages[0]!.objects.map(({ id, x }) => ({ id, x }))).toEqual([
      { id: "t0", x: 0 }, { id: "t1", x: 1 }
    ]);
  });

  it("refuses empty, oversized, and nested batches in the schema and engine", () => {
    const before = documentWith(1);
    const leaf = { op: "moveObject" as const, objectId: "t0", x: 1, y: 2 };
    for (const patches of [[], Array.from({ length: 257 }, () => leaf), [{ op: "batch" as const, patches: [leaf] }]]) {
      const batch = { op: "batch" as const, patches };
      expect(BatchDocumentPatchSchema.safeParse(batch).success).toBe(false);
      expect(() => applyPatch(before, batch, { now })).toThrow();
    }
    const maximum = { op: "batch" as const, patches: Array.from({ length: 256 }, () => leaf) };
    expect(BatchDocumentPatchSchema.safeParse(maximum).success).toBe(true);
    expect(applyPatch(before, maximum, { now }).pages[0]!.objects[0]).toMatchObject({ x: 1, y: 2 });
  });

  it("shares every object a patch does not touch, and replaces the one it does", () => {
    const before = documentWith(4);
    const after = applyPatch(before, { op: "moveObject", objectId: "t2", x: 50, y: 60 }, { now });
    const [b, a] = [before.pages[0]!.objects, after.pages[0]!.objects];
    expect(a[0]).toBe(b[0]);
    expect(a[1]).toBe(b[1]);
    expect(a[3]).toBe(b[3]);
    expect(a[2]).not.toBe(b[2]);
    expect(a[2]).toMatchObject({ id: "t2", x: 50, y: 60 });
    // The input is untouched.
    expect(b[2]).toMatchObject({ id: "t2", x: 2, y: 0 });
    expect(after.pages[0]!.objects).not.toBe(before.pages[0]!.objects);
  });

  it("freezes results under test, so an in-place mutation that would reach shared snapshots throws", () => {
    const document = documentWith(2);
    expect(Object.isFrozen(document)).toBe(true);
    expect(Object.isFrozen(document.pages[0]!.objects)).toBe(true);
    expect(Object.isFrozen(document.pages[0]!.objects[0])).toBe(true);
    expect(() => {
      (document.pages[0]!.objects as DocumentObject[]).push(textObject("x", 0));
    }).toThrow(TypeError);
  });

  it("still fully validates and normalizes a document the engine did not produce", () => {
    const handBuilt = createEmptyDocument({ title: "t", now }) as ChemDraftDocument;
    const loose = {
      ...handBuilt,
      pages: [{ ...handBuilt.pages[0]!, objects: [{ id: "a", type: "text", x: 0, y: 0, width: 1, height: 1, text: "a" }] }]
    } as unknown as ChemDraftDocument;
    const result = applyPatch(loose, { op: "moveObject", objectId: "a", x: 5, y: 5 }, { now });
    // Defaults the schema supplies (rotation, style, spans) are filled in, as the old full parse did.
    expect(result.pages[0]!.objects[0]).toMatchObject({ id: "a", x: 5, rotation: 0, style: {}, spans: [] });
    expect(() =>
      applyPatch({ ...handBuilt, bogus: true } as unknown as ChemDraftDocument, { op: "setSelection", objectIds: [] }, { now })
    ).toThrow();
  });

  it("still rejects invalid changes, and applies nothing when a patch in the batch fails", () => {
    const document = documentWith(2);
    expect(() => applyPatch(document, { op: "updateObject", objectId: "t0", changes: { x: Number.NaN } }, { now })).toThrow();
    expect(() =>
      applyPatches(document, [
        { op: "moveObject", objectId: "t0", x: 9, y: 9 },
        { op: "removeObject", objectId: "missing" }
      ], { now })
    ).toThrow(DocumentPatchError);
    expect(document.pages[0]!.objects[0]).toMatchObject({ x: 0 });
  });

  it("passes compatibility warnings, styles, and plugin data through by reference", () => {
    const base = createEmptyDocument({ title: "t", now });
    const imported = applyPatch(
      {
        ...base,
        styles: { preset: "acs" },
        compatibility: { warnings: [{ code: "cdxml.w", message: "approximated" }] }
      } as ChemDraftDocument,
      { op: "addObject", pageId: base.pages[0]!.id, object: textObject("t", 0) },
      { now }
    );
    const edited = applyPatch(imported, { op: "moveObject", objectId: "t", x: 3, y: 3 }, { now });
    expect(edited.compatibility).toBe(imported.compatibility);
    expect(edited.styles).toBe(imported.styles);
    expect(edited.plugins).toBe(imported.plugins);
    expect(edited.compatibility.warnings).toHaveLength(1);
  });

  it("re-admits a document derived by replacing objects, so the next edit still shares", () => {
    const base = documentWith(4);
    const page = base.pages[0]!;
    const replaced = { ...page.objects[1]!, x: 99 } as DocumentObject;
    const derived = { ...base, pages: [{ ...page, objects: page.objects.map((object, index) => (index === 1 ? replaced : object)) }] };
    const adopted = adoptDerivedDocument(base, derived);
    expect(adopted.pages[0]!.objects[0]).toBe(page.objects[0]);
    expect(adopted.pages[0]!.objects[1]).toMatchObject({ id: "t1", x: 99 });
    // The next patch starts from the adopted document instead of deep-copying it: untouched
    // objects keep their identity.
    const next = applyPatch(adopted, { op: "moveObject", objectId: "t3", x: 1, y: 1 }, { now });
    expect(next.pages[0]!.objects[0]).toBe(page.objects[0]);
    expect(next.pages[0]!.objects[1]).toBe(adopted.pages[0]!.objects[1]);
  });

  it("validates what a derived document replaced, and ignores a base the engine did not produce", () => {
    const base = documentWith(2);
    const page = base.pages[0]!;
    const invalid = { ...base, pages: [{ ...page, objects: [{ ...page.objects[0]!, x: Number.NaN } as DocumentObject, page.objects[1]!] }] };
    expect(() => adoptDerivedDocument(base, invalid)).toThrow();

    const handBuilt = createEmptyDocument({ title: "t", now }) as ChemDraftDocument;
    const derived = { ...handBuilt, title: "u" };
    expect(adoptDerivedDocument(handBuilt, derived)).toBe(derived);
  });

  it("admits an outside document once, as an independent copy the next edit shares from", () => {
    const outside = JSON.parse(JSON.stringify(documentWith(3))) as ChemDraftDocument;
    expect(isEngineDocument(outside)).toBe(false);
    const admitted = toEngineDocument(outside);
    expect(isEngineDocument(admitted)).toBe(true);
    expect(admitted).not.toBe(outside);
    expect(admitted.pages[0]!.objects[0]).not.toBe(outside.pages[0]!.objects[0]);
    expect(toEngineDocument(admitted)).toBe(admitted);
    const edited = applyPatch(admitted, { op: "moveObject", objectId: "t2", x: 5, y: 5 }, { now });
    expect(edited.pages[0]!.objects[0]).toBe(admitted.pages[0]!.objects[0]);
  });

  it("admits a freshly parsed document as it is, without copying, and shares from it on the next edit", () => {
    const parsed = deserializeDocument(JSON.stringify(documentWith(3)));
    expect(isEngineDocument(parsed)).toBe(false);
    const admitted = admitParsedDocument(parsed);
    expect(admitted).toBe(parsed);
    expect(isEngineDocument(admitted)).toBe(true);
    // Frozen under test like every engine document, so a caller that broke the hand-over contract
    // and mutated it would throw rather than silently rewrite shared snapshots.
    expect(Object.isFrozen(admitted.pages[0]!.objects[0])).toBe(true);
    expect(admitParsedDocument(admitted)).toBe(admitted);
    expect(toEngineDocument(admitted)).toBe(admitted);
    const edited = applyPatch(admitted, { op: "moveObject", objectId: "t2", x: 5, y: 5 }, { now });
    expect(edited.pages[0]!.objects[0]).toBe(admitted.pages[0]!.objects[0]);
    expect(edited.pages[0]!.objects[2]).toMatchObject({ x: 5, y: 5 });
  });

  it("admits a created empty document as it is", () => {
    const created = createEmptyDocument({ title: "t", now });
    expect(admitParsedDocument(created)).toBe(created);
    expect(isEngineDocument(created)).toBe(true);
  });

  it("removes a run of objects in one pass with the same result as one patch at a time", () => {
    const base = documentWith(6);
    const page = base.pages[0]!;
    // A duplicate id, as a parsed legacy file may carry (addObject refuses one): removal takes the
    // first remaining one each time.
    const outside = JSON.parse(JSON.stringify(base)) as ChemDraftDocument;
    outside.pages[0]!.objects.push(textObject("t1", 99));
    outside.selection = { pageId: page.id, objectIds: ["t0", "t1", "t4"] };
    const withDuplicate = toEngineDocument(outside);
    const removals = ["t1", "t4", "t1", "t2"].map((objectId) => ({ op: "removeObject" as const, objectId }));
    const batched = applyPatches(withDuplicate, removals, { now });
    const sequential = removals.reduce((document, patch) => applyPatch(document, patch, { now }), withDuplicate);
    expect(batched.pages[0]!.objects.map((object) => [object.id, object.x])).toEqual(
      sequential.pages[0]!.objects.map((object) => [object.id, object.x])
    );
    expect(batched.pages[0]!.objects.map((object) => object.id)).toEqual(["t0", "t3", "t5"]);
    expect(batched.selection.objectIds).toEqual(sequential.selection.objectIds);
    expect(batched.selection.objectIds).toEqual(["t0"]);

    // And a missing id still fails the whole batch, naming it.
    expect(() => applyPatches(withDuplicate, [...removals, { op: "removeObject", objectId: "t1" }], { now }))
      .toThrow('object "t1" does not exist');
  });

  it("fails a batched removal on the id a sequential run would fail on, before removing anything", () => {
    const base = documentWith(3);
    // One "t0" and one "t1": [t1, t0, t0, t1] fails sequentially on the second "t0".
    const removals = ["t1", "t0", "t0", "t1"].map((objectId) => ({ op: "removeObject" as const, objectId }));
    expect(() => removals.reduce((document, patch) => applyPatch(document, patch, { now }), base))
      .toThrow('object "t0" does not exist');
    expect(() => applyPatches(base, removals, { now })).toThrow('object "t0" does not exist');
    expect(base.pages[0]!.objects.map((object) => object.id)).toEqual(["t0", "t1", "t2"]);
  });

  it("fails a batched removal whose patch names no id, as a single removal does", () => {
    const base = documentWith(2);
    const removals = [
      { op: "removeObject" as const, objectId: "t0" },
      { op: "removeObject" as const, objectId: undefined as unknown as string }
    ];
    expect(() => applyPatches(base, removals, { now })).toThrow(DocumentPatchError);
    expect(() => applyPatches(base, removals, { now })).toThrow('object "undefined" does not exist');
  });

  it("prunes crossings per page when a run of removals deletes both crossed molecules", () => {
    const molecule = (id: string, y: number): DocumentObject => ({
      id, type: "molecule", x: 0, y, width: 60, height: 60, rotation: 0, style: {},
      structureFormat: "smiles", structure: "CC",
      atoms: [
        { id: "a1", element: "C", x: 0, y, formalCharge: 0 },
        { id: "a2", element: "C", x: 60, y: 60 - y, formalCharge: 0 }
      ],
      bonds: [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }],
      superatoms: [],
      rGroups: []
    } as unknown as DocumentObject);
    const empty = createEmptyDocument({ title: "t", now });
    const pageId = empty.pages[0]!.id;
    const ref = (objectId: string) => ({ objectId, bondId: "b1" });
    const crossing = (left: string, right: string) => ({
      op: "setCrossingOverride" as const, pageId, crossing: { bonds: [ref(left), ref(right)] as [ReturnType<typeof ref>, ReturnType<typeof ref>], front: ref(left) }
    });
    // Two crossed pairs, plus one crossing that ties a deleted molecule to a surviving one.
    const drawn = applyPatches(empty, [
      ...["m1", "m2", "m3", "m4"].map((id, index) => ({ op: "addObject" as const, pageId, object: molecule(id, index % 2 === 0 ? 0 : 60) })),
      crossing("m1", "m2"),
      crossing("m3", "m4"),
      crossing("m1", "m3")
    ], { now });
    expect(drawn.pages[0]!.crossings).toHaveLength(3);

    const removals = ["m1", "m2"].map((objectId) => ({ op: "removeObject" as const, objectId }));
    const batched = applyPatches(drawn, removals, { now });
    const sequential = removals.reduce((document, patch) => applyPatch(document, patch, { now }), drawn);
    expect(batched.pages[0]!.crossings).toEqual(sequential.pages[0]!.crossings);
    expect(batched.pages[0]!.crossings.map((entry) => entry.bonds.map((bond) => bond.objectId))).toEqual([["m3", "m4"]]);
  });

  it("resolves an id to its first occurrence after a removal shifts a page that repeats it", () => {
    const base = documentWith(1);
    // [t0, Y(x=1), Y(x=2)]: the index records Y at slot 1. Removing t0 shifts both Ys down, so slot
    // 1 now holds the second Y — which shares the id and would pass a positional check.
    const outside = JSON.parse(JSON.stringify(base)) as ChemDraftDocument;
    outside.pages[0]!.objects.push(textObject("Y", 1), textObject("Y", 2));
    const withDuplicate = toEngineDocument(outside);
    const patches = [
      { op: "removeObject" as const, objectId: "t0" },
      { op: "updateObject" as const, objectId: "Y", changes: { x: 99 } }
    ];
    const batched = applyPatches(withDuplicate, patches, { now });
    const sequential = patches.reduce((document, patch) => applyPatch(document, patch, { now }), withDuplicate);
    expect(batched.pages[0]!.objects.map((object) => [object.id, object.x])).toEqual([["Y", 99], ["Y", 2]]);
    expect(sequential.pages[0]!.objects.map((object) => [object.id, object.x])).toEqual([["Y", 99], ["Y", 2]]);

    // The same after a batched run of removals, which replaces the page's array outright.
    const outsideTwo = JSON.parse(JSON.stringify(documentWith(2))) as ChemDraftDocument;
    outsideTwo.pages[0]!.objects.push(textObject("Y", 1), textObject("Y", 2));
    const afterRun = applyPatches(toEngineDocument(outsideTwo), [
      { op: "removeObject", objectId: "t0" },
      { op: "removeObject", objectId: "t1" },
      { op: "updateObject", objectId: "Y", changes: { x: 99 } }
    ], { now });
    expect(afterRun.pages[0]!.objects.map((object) => [object.id, object.x])).toEqual([["Y", 99], ["Y", 2]]);
  });

  it("validates compatibility, styles, and plugin data a derived document replaced", () => {
    const base = documentWith(1);
    expect(() => adoptDerivedDocument(base, { ...base, styles: "not-an-object" } as unknown as ChemDraftDocument)).toThrow();
    expect(() => adoptDerivedDocument(base, { ...base, plugins: [] } as unknown as ChemDraftDocument)).toThrow();
    expect(() =>
      adoptDerivedDocument(base, { ...base, compatibility: { warnings: [{ bogus: true }] } } as unknown as ChemDraftDocument)
    ).toThrow();
    // A valid replacement is admitted and kept.
    const adopted = adoptDerivedDocument(base, { ...base, styles: { preset: "acs" } });
    expect(isEngineDocument(adopted)).toBe(true);
    expect(adopted.styles).toEqual({ preset: "acs" });
  });

  it("sets a page's whole stacking order in one patch, and refuses anything but a permutation", () => {
    const base = documentWith(4);
    const pageId = base.pages[0]!.id;
    const withSelection = applyPatch(base, { op: "setSelection", pageId, objectIds: ["t1"] }, { now });
    const reordered = applyPatch(withSelection, { op: "setObjectOrder", pageId, objectIds: ["t2", "t0", "t3", "t1"] }, { now });
    expect(reordered.pages[0]!.objects.map((object) => object.id)).toEqual(["t2", "t0", "t3", "t1"]);
    // Objects move, they are not copied, and the selection stands.
    expect(reordered.pages[0]!.objects[3]).toBe(withSelection.pages[0]!.objects[1]);
    expect(reordered.selection.objectIds).toEqual(["t1"]);
    // Later lookups see the new positions.
    const moved = applyPatch(reordered, { op: "moveObject", objectId: "t3", x: 7, y: 7 }, { now });
    expect(moved.pages[0]!.objects[2]).toMatchObject({ id: "t3", x: 7 });

    for (const objectIds of [["t0", "t1", "t2"], ["t0", "t1", "t2", "t2"], ["t0", "t1", "t2", "zz"], ["t0", "t1", "t2", "t3", "t3"]]) {
      expect(() => applyPatch(base, { op: "setObjectOrder", pageId, objectIds }, { now })).toThrow(DocumentPatchError);
    }
    expect(() => applyPatch(base, { op: "setObjectOrder", pageId: "nope", objectIds: ["t0", "t1", "t2", "t3"] }, { now }))
      .toThrow(DocumentPatchError);
  });

  it("keeps the page shell validated: a layout whose size disagrees with the page is refused", () => {
    const document = documentWith(1);
    const page = document.pages[0]!;
    expect(() =>
      applyPatch(document, { op: "updatePageLayout", pageId: page.id, layout: { ...page.layout, widthPx: -5 } }, { now })
    ).toThrow();
  });
});

describe("picture data through an edit", () => {
  /** A PNG of `dataBytes` image data (not inflated by the validator), as base64: a phone photo's size. */
  function largePngBase64(dataBytes: number): string {
    const bytes = new Uint8Array(33 + 12 + dataBytes + 12);
    const view = new DataView(bytes.buffer);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    view.setUint32(8, 13);
    bytes.set(new TextEncoder().encode("IHDR"), 12);
    view.setUint32(16, 3264);
    view.setUint32(20, 2448);
    bytes.set([8, 6, 0, 0, 0], 24);
    view.setUint32(33, dataBytes);
    bytes.set(new TextEncoder().encode("IDAT"), 37);
    for (let index = 0; index < dataBytes; index += 1) bytes[41 + index] = (index * 2654435761) >>> 24;
    bytes.set(new TextEncoder().encode("IEND"), 41 + dataBytes + 8);
    return Buffer.from(bytes).toString("base64");
  }

  function pictureDocument(): ChemDraftDocument {
    const base = createEmptyDocument({ title: "t", now });
    const picture = createImageGraphicObject({ id: "g1", mimeType: "image/png", dataBase64: largePngBase64(3_000_000), center: { x: 300, y: 300 } });
    return applyPatch(base, { op: "addObject", pageId: base.pages[0]!.id, object: picture }, { now });
  }

  /** Every base64 decode the edit runs: the engine's own and `atob`. */
  function countingDecodes() {
    const atob = vi.spyOn(globalThis, "atob");
    const fromBase64 = "fromBase64" in Uint8Array ? vi.spyOn(Uint8Array as unknown as { fromBase64: (value: string) => Uint8Array }, "fromBase64") : undefined;
    return { count: () => atob.mock.calls.length + (fromBase64?.mock.calls.length ?? 0), restore: () => { atob.mockRestore(); fromBase64?.mockRestore(); } };
  }

  it("moves, nudges, resizes, turns and restyles a large picture without decoding it", () => {
    const document = pictureDocument();
    const picture = document.pages[0]!.objects[0] as GraphicObject;
    const decodes = countingDecodes();
    try {
      const edited = applyPatches(document, [
        { op: "moveObject", objectId: "g1", x: picture.x + 1, y: picture.y },
        { op: "updateObject", objectId: "g1", changes: { x: picture.x + 2 } },
        { op: "updateObject", objectId: "g1", changes: { width: picture.width / 2, height: picture.height / 2, rotation: 90 } },
        // A whole-data change that keeps the picture, as a frame edit spreading the old data writes it.
        { op: "updateObject", objectId: "g1", changes: { data: { ...picture.data } } as Partial<DocumentObject> },
        { op: "updateObject", objectId: "g1", changes: { style: { opacity: 0.5 } } as Partial<DocumentObject> }
      ], { now });
      expect(decodes.count()).toBe(0);
      const after = edited.pages[0]!.objects[0] as GraphicObject;
      expect(after).toMatchObject({ x: picture.x + 2, width: picture.width / 2, rotation: 90 });
      expect(after.data.image).toEqual(picture.data.image);
      expect(after.data.image!.dataBase64).toBe(picture.data.image!.dataBase64);
    } finally {
      decodes.restore();
    }
  });

  it("still checks picture data an edit replaces, and an image size it changes", () => {
    const document = pictureDocument();
    const picture = document.pages[0]!.objects[0] as GraphicObject;
    const image = picture.data.image!;
    const decodes = countingDecodes();
    try {
      // A new, valid picture is decoded and checked.
      const replaced = applyPatch(document, { op: "updateObject", objectId: "g1",
        changes: { data: { image: { ...image, dataBase64: largePngBase64(1000) } } } as Partial<DocumentObject> }, { now });
      expect(decodes.count()).toBeGreaterThan(0);
      expect((replaced.pages[0]!.objects[0] as GraphicObject).data.image!.dataBase64).not.toBe(image.dataBase64);
    } finally {
      decodes.restore();
    }
    expect(() => applyPatch(document, { op: "updateObject", objectId: "g1",
      changes: { data: { image: { ...image, dataBase64: "AAA*" } } } as Partial<DocumentObject> }, { now }))
      .toThrow("Image object g1 has invalid base64 image data.");
    expect(() => applyPatch(document, { op: "updateObject", objectId: "g1",
      changes: { data: { image: { ...image, pixelWidth: 40_000 } } } as Partial<DocumentObject> }, { now })).toThrow(DocumentPatchError);
    // The trust lasts only for that one edit: a later object with the same data in a new document is checked again.
    expect(() => GraphicObjectSchema.parse({ ...picture, data: { image: { ...image, dataBase64: `${image.dataBase64}*` } } })).toThrow();
  });
});

describe("adoptDerivedDocument cost", () => {
  const editedCopies = (objects: readonly DocumentObject[]) =>
    objects.map(object => ({ ...object, x: object.x + 1 }) as DocumentObject);

  it("scans the page a bounded number of times, not once per replaced object", () => {
    const base = documentWith(300);
    const page = base.pages[0]!;
    let reads = 0;
    const objects = new Proxy(editedCopies(page.objects), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver);
      }
    });
    const next = { ...base, pages: [{ ...page, objects }] } as ChemDraftDocument;
    adoptDerivedDocument(base, next);
    // Fails before the fix: the page index was rebuilt per replaced object, 90900 reads (about 300 x 303).
    expect(reads).toBeLessThan(10 * 300);
  });

  it("lets every edited copy keep its predecessor's identity", () => {
    const base = documentWith(300);
    const page = base.pages[0]!;
    const next = { ...base, pages: [{ ...page, objects: editedCopies(page.objects) }] } as ChemDraftDocument;
    const adopted = adoptDerivedDocument(base, next);
    for (let i = 0; i < 300; i += 1) {
      const original = base.pages[0]!.objects[i]!;
      const copy = adopted.pages[0]!.objects[i]!;
      expect(hasObjectIdentity(copy, objectIdentity(original))).toBe(true);
      expect(copy).toEqual({ ...original, x: original.x + 1 });
    }
  });

  it("resolves a duplicated page id to its first page, as find does", () => {
    const source = documentWith(1);
    const first = source.pages[0]!;
    const base = toEngineDocument({
      ...source,
      pages: [first, { ...first, objects: [textObject("on-second-page", 5)] }]
    } as ChemDraftDocument);
    const [basePage0, basePage1] = [base.pages[0]!, base.pages[1]!];
    const next = {
      ...base,
      pages: [
        { ...basePage0, objects: editedCopies(basePage0.objects) },
        { ...basePage1, objects: editedCopies(basePage1.objects) }
      ]
    } as ChemDraftDocument;
    const adopted = adoptDerivedDocument(base, next);
    expect(hasObjectIdentity(adopted.pages[0]!.objects[0]!, objectIdentity(basePage0.objects[0]!))).toBe(true);
    expect(hasObjectIdentity(adopted.pages[1]!.objects[0]!, objectIdentity(basePage1.objects[0]!))).toBe(false);
  });
});

describe("moving a graphic carries its page-space drawing", () => {
  function graphic(): GraphicObject {
    return GraphicObjectSchema.parse({
      id: "g", type: "graphic", graphicKind: "path", x: 10, y: 20, width: 40, height: 30, rotation: 0, style: {},
      data: {
        artPathKind: "bezier", pathClosed: true,
        pathNodes: [
          { point: { x: 10, y: 20 }, outControl: { x: 20, y: 18 } },
          { point: { x: 50, y: 20 }, inControl: { x: 45, y: 15 } },
          { point: { x: 30, y: 50 } }
        ],
        lineStart: { x: 10, y: 20 }, lineEnd: { x: 50, y: 50 }, pathControlPoint: { x: 30, y: 25 }, arcCenter: { x: 30, y: 35 },
        freehandPoints: [{ x: 11, y: 21, pressure: 0.5 }, { x: 12, y: 22 }],
        cachedFreehandPathD: "M 1 1 L 2 2", cachedFreehandPathRevision: "r1"
      }
    });
  }

  function documentWithGraphic(): ChemDraftDocument {
    const base = createEmptyDocument({ now });
    return applyPatch(base, { op: "addObject", pageId: base.pages[0].id, object: graphic() }, { now });
  }

  const moved = (document: ChemDraftDocument) => document.pages[0].objects[0] as GraphicObject;

  function expectCarriedBy(after: GraphicObject, dx: number, dy: number) {
    const before = graphic();
    const shift = (point: { x: number; y: number }) => ({ x: point.x + dx, y: point.y + dy });
    expect(after.data.pathNodes).toEqual(before.data.pathNodes!.map(node => ({
      point: shift(node.point),
      ...(node.inControl ? { inControl: shift(node.inControl) } : {}),
      ...(node.outControl ? { outControl: shift(node.outControl) } : {})
    })));
    for (const key of ["lineStart", "lineEnd", "pathControlPoint", "arcCenter"] as const) expect(after.data[key]).toEqual(shift(before.data[key]!));
    expect(after.data.freehandPoints).toEqual([{ x: 11 + dx, y: 21 + dy, pressure: 0.5 }, { x: 12 + dx, y: 22 + dy }]);
    expect(after.data.cachedFreehandPathD).toBeUndefined();
    expect(after.data.cachedFreehandPathRevision).toBeUndefined();
    expect(after.data.artPathKind).toBe("bezier");
    expect(after.data.pathClosed).toBe(true);
  }

  it("moveObject moves the path nodes and every other page-space point with the frame", () => {
    const after = moved(applyPatch(documentWithGraphic(), { op: "moveObject", objectId: "g", x: 35, y: 5 }, { now }));
    expect(after).toMatchObject({ x: 35, y: 5, width: 40, height: 30 });
    expectCarriedBy(after, 25, -15);
  });

  it("a frame-only updateObject that changes x/y moves the drawing too", () => {
    const after = moved(applyPatch(documentWithGraphic(), { op: "updateObject", objectId: "g", changes: { x: 4, y: 26, width: 40, rotation: 30 } }, { now }));
    expect(after).toMatchObject({ x: 4, y: 26, rotation: 30 });
    expectCarriedBy(after, -6, 6);
  });

  it("treats data: undefined as no new data, so the drawing moves with the frame", () => {
    const plain = moved(applyPatch(documentWithGraphic(), { op: "updateObject", objectId: "g", changes: { x: 35 } }, { now }));
    const undefinedData = moved(applyPatch(documentWithGraphic(), { op: "updateObject", objectId: "g", changes: { x: 35, data: undefined } }, { now }));
    expect(undefinedData).toEqual(plain);
    expect(undefinedData).toMatchObject({ x: 35, y: 20 });
    expectCarriedBy(undefinedData, 25, 0);
  });

  it("leaves the drawing as given when the update brings its own data or resizes the frame", () => {
    const data = { ...graphic().data, pathNodes: [{ point: { x: 1, y: 2 } }] };
    const withData = moved(applyPatch(documentWithGraphic(), { op: "updateObject", objectId: "g", changes: { x: 40, y: 40, data } }, { now }));
    expect(withData.data.pathNodes).toEqual([{ point: { x: 1, y: 2 } }]);
    const resized = moved(applyPatch(documentWithGraphic(), { op: "updateObject", objectId: "g", changes: { x: 0, y: 0, width: 80 } }, { now }));
    expect(resized.data.pathNodes).toEqual(graphic().data.pathNodes);
    const unmoved = moved(applyPatch(documentWithGraphic(), { op: "moveObject", objectId: "g", x: 10, y: 20 }, { now }));
    expect(unmoved.data).toEqual(graphic().data);
  });

  it("moves non-graphic objects by their frame alone, as before", () => {
    const after = applyPatch(documentWith(1), { op: "moveObject", objectId: "t0", x: 50, y: 60 }, { now });
    expect(after.pages[0].objects[0]).toMatchObject({ x: 50, y: 60, width: 10, height: 10 });
  });
});
