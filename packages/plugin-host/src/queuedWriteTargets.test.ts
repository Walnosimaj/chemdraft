import { describe, expect, it } from "vitest";
import { applyPatch, createEmptyDocument, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createUserEditLog, earliestWriteBase, queuedWriteChangedTargetIds, queuedWriteTargetChangedMessage, queuedWriteTargetIds,
  queuedWriteUnbasedMessage } from "./queuedWriteTargets";

const text = (id: string, x: number): TextObject => ({ id, type: "text", x, y: 10, width: 40, height: 12, rotation: 0,
  style: {}, text: id, spans: [] });

function documentWith(...objects: TextObject[]): ChemDraftDocument {
  let document = createEmptyDocument();
  for (const object of objects) document = applyPatch(document, { op: "addObject", pageId: document.pages[0]!.id, object });
  return document;
}

describe("queuedWriteTargetIds", () => {
  it("lists every existing object a patch updates, moves, reorders or removes, through nested batches", () => {
    expect(queuedWriteTargetIds({ op: "batch", patches: [
      { op: "updateObject", objectId: "a", changes: { x: 1 } },
      { op: "batch", patches: [{ op: "moveObject", objectId: "b", x: 1, y: 2 }, { op: "removeObject", objectId: "a" }] },
      { op: "reorderObject", objectId: "c", placement: "front" },
      { op: "removeAnnotation", annotationId: "d" }
    ] })).toEqual(["a", "b", "c", "d"]);
  });

  it("counts every object a setObjectOrder names: it restacks them all", () => {
    expect(queuedWriteTargetIds({ op: "setObjectOrder", pageId: "page", objectIds: ["c", "a", "b"] })).toEqual(["c", "a", "b"]);
    expect(queuedWriteTargetIds({ op: "batch", patches: [{ op: "setObjectOrder", pageId: "page", objectIds: ["b", "a"] },
      { op: "updateObject", objectId: "c", changes: { x: 1 } }] })).toEqual(["b", "a", "c"]);
  });

  it("does not count insertions or page-level changes as targets", () => {
    expect(queuedWriteTargetIds({ op: "addObject", pageId: "page", object: text("new", 0) })).toEqual([]);
    expect(queuedWriteTargetIds({ op: "setSelection", objectIds: ["a"] })).toEqual([]);
  });
});

describe("createUserEditLog", () => {
  it("passes a write when the user's edit left its targets unchanged, even as new object instances", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0), text("b", 50));
    const base = log.base("tab");
    log.record("tab", start, structuredClone(start));
    expect(log.refusal("tab", base, ["a", "b"], start)).toBeUndefined();
  });

  it("names a target an edit after the base changed, and ignores changes to objects the write does not target", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0), text("b", 50));
    const base = log.base("tab");
    const moved = applyPatch(start, { op: "moveObject", objectId: "b", x: 90, y: 10 });
    log.record("tab", start, moved);
    expect(log.refusal("tab", base, ["a"], moved)).toBeUndefined();
    expect(log.refusal("tab", base, ["a", "b"], moved)).toBe(queuedWriteTargetChangedMessage("b", moved));
  });

  it("names a target an edit removed or added", () => {
    const start = documentWith(text("a", 0));
    const removed = applyPatch(start, { op: "removeObject", objectId: "a" });
    const log = createUserEditLog();
    const first = log.base("tab");
    log.record("tab", start, removed);
    expect(log.refusal("tab", first, ["a"], removed)).toContain("\"a\" was changed");
    const second = log.base("tab");
    log.record("tab", removed, start);
    expect(log.refusal("tab", second, ["a"], start)).toContain("\"a\" was changed");
  });

  it("names an object an edit moved to another page under the same id", () => {
    const start = documentWith(text("a", 0));
    const twoPages = { ...start, pages: [...start.pages, { ...start.pages[0]!, id: "second", objects: [] }] };
    const moved = { ...twoPages, pages: [{ ...twoPages.pages[0]!, objects: [] }, { ...twoPages.pages[1]!, objects: twoPages.pages[0]!.objects }] };
    const log = createUserEditLog();
    const base = log.base("tab");
    log.record("tab", twoPages, moved);
    expect(log.refusal("tab", base, ["a"])).toBe(queuedWriteTargetChangedMessage("a"));
  });

  // Round 6 (stacking order): a user's Bring to Front or Send to Back logs the object it restacked, so a
  // setObjectOrder write based before it, which names every object on the page, is refused.
  it("names the object a Bring to Front or Send to Back restacked, and refuses a setObjectOrder write based before it", () => {
    const start = documentWith(text("a", 0), text("b", 50), text("c", 90), text("d", 130));
    const pageId = start.pages[0]!.id;
    const front = applyPatch(start, { op: "reorderObject", objectId: "b", placement: "front" });
    expect(front.pages[0]!.objects.map(object => object.id)).toEqual(["a", "c", "d", "b"]);
    const log = createUserEditLog();
    const base = log.base("tab");
    log.record("tab", start, front);
    // The write restores the order it read: every object it names is a target, and "b" was restacked.
    const restore = { op: "setObjectOrder" as const, pageId, objectIds: ["a", "b", "c", "d"] };
    expect(log.refusal("tab", base, queuedWriteTargetIds(restore), front)).toBe(queuedWriteTargetChangedMessage("b", front));
    // Only the restacked object counts as changed: an update to an object it passed still lands.
    expect(log.refusal("tab", base, ["c", "d"], front)).toBeUndefined();
    const back = applyPatch(start, { op: "reorderObject", objectId: "c", placement: "back" });
    expect(back.pages[0]!.objects.map(object => object.id)).toEqual(["c", "a", "b", "d"]);
    const afterBack = log.base("tab");
    log.record("tab", start, back);
    expect(log.refusal("tab", afterBack, ["a", "b", "c", "d"], back)).toBe(queuedWriteTargetChangedMessage("c", back));
    expect(log.refusal("tab", afterBack, ["a", "b", "d"], back)).toBeUndefined();
    // A user's own setObjectOrder (a full restack) is logged the same way.
    const reversed = applyPatch(start, { op: "setObjectOrder", pageId, objectIds: ["d", "c", "b", "a"] });
    const afterReverse = log.base("tab");
    log.record("tab", start, reversed);
    expect(log.refusal("tab", afterReverse, queuedWriteTargetIds(restore), reversed)).toContain("was changed while the plugin was working");
  });

  it("does not count edits logged before the base: a write that read the edited document lands", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0));
    const moved = applyPatch(start, { op: "moveObject", objectId: "a", x: 80, y: 10 });
    log.record("tab", start, moved);
    expect(log.refusal("tab", log.base("tab"), ["a"], moved)).toBeUndefined();
  });

  it("refuses nothing when no edit was logged after the base (a drag cancelled back to its start records no entry)", () => {
    const log = createUserEditLog();
    const base = log.base("tab");
    expect(log.refusal("tab", base, () => { throw new Error("targets are read only when an edit was logged since"); })).toBeUndefined();
  });

  it("does not log writes: two writes based before one edit both land on an object the edit left alone", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0), text("note", 50));
    const first = log.base("tab");
    const second = log.base("tab");
    log.record("tab", start, applyPatch(start, { op: "moveObject", objectId: "a", x: 80, y: 10 }));
    expect(log.refusal("tab", first, ["note"])).toBeUndefined();
    expect(log.refusal("tab", second, ["note"])).toBeUndefined();
    expect(log.refusal("tab", second, ["a"])).toBe(queuedWriteTargetChangedMessage("a"));
  });

  it("checks each tab against its own log only", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0));
    const inA = log.base("A");
    const inB = log.base("B");
    log.record("A", start, applyPatch(start, { op: "moveObject", objectId: "a", x: 80, y: 10 }));
    expect(log.refusal("B", inB, ["a"])).toBeUndefined();
    expect(log.refusal("A", inA, ["a"])).toBe(queuedWriteTargetChangedMessage("a"));
  });

  it("refuses a write with no base, a base from another tab, or a base the tab's log never reached", () => {
    const log = createUserEditLog();
    const start = documentWith(text("a", 0));
    expect(log.refusal("A", undefined, ["a"])).toBe(queuedWriteUnbasedMessage());
    expect(log.refusal("A", log.base("B"), ["a"])).toBe(queuedWriteUnbasedMessage());
    log.record("A", start, applyPatch(start, { op: "moveObject", objectId: "a", x: 80, y: 10 }));
    const base = log.base("A");
    log.forget("A");
    expect(log.refusal("A", base, [])).toBe(queuedWriteUnbasedMessage());
  });

  /** Moves `id` to x = `x` and logs it as the user's edit. */
  const userMove = (log: ReturnType<typeof createUserEditLog>, document: ChemDraftDocument, id: string, x: number) => {
    const next = applyPatch(document, { op: "moveObject", objectId: id, x, y: 10 });
    log.record("tab", document, next);
    return next;
  };

  it("a long run of edits to one object (a held arrow key) never refuses a write to an object edited before the write's base", () => {
    const log = createUserEditLog();
    let document = documentWith(text("a", 0), text("b", 50));
    document = userMove(log, document, "a", 80);
    const base = log.base("tab");
    for (let press = 1; press <= 100; press += 1) document = userMove(log, document, "b", 50 + press);
    expect(log.refusal("tab", base, ["a"], document)).toBeUndefined();
    // The presses after the base still refuse a write to the object they moved.
    expect(log.refusal("tab", base, ["a", "b"], document)).toBe(queuedWriteTargetChangedMessage("b", document));
  });

  it("many edits to different objects never refuse a write to an object last changed before its base, and still refuse every one after it", () => {
    const log = createUserEditLog();
    let document = documentWith(text("a", 0), ...Array.from({ length: 200 }, (_, index) => text(`n${index}`, index)));
    const early = log.base("tab");
    document = userMove(log, document, "a", 80);
    for (let index = 0; index < 100; index += 1) document = userMove(log, document, `n${index}`, 500);
    const middle = log.base("tab");
    for (let index = 100; index < 200; index += 1) document = userMove(log, document, `n${index}`, 500);

    // Based after "a" and n0..n99 were last changed: none of them refuses, however many edits followed.
    expect(log.refusal("tab", middle, ["a", "n0", "n50", "n99"])).toBeUndefined();
    // Every object changed after the base refuses.
    for (const id of ["n100", "n150", "n199"]) expect(log.refusal("tab", middle, ["a", id])).toBe(queuedWriteTargetChangedMessage(id));
    // An early base is refused for all of them, the first edit included.
    for (const id of ["a", "n0", "n99", "n199"]) expect(log.refusal("tab", early, [id])).toBe(queuedWriteTargetChangedMessage(id));
    expect(log.refusal("tab", log.base("tab"), ["a", "n0", "n199"])).toBeUndefined();
  });

  it("an object changed before the base and again after it is refused", () => {
    const log = createUserEditLog();
    let document = documentWith(text("a", 0), text("b", 50));
    document = userMove(log, document, "a", 10);
    const base = log.base("tab");
    for (let index = 0; index < 100; index += 1) document = userMove(log, document, "b", 60 + index);
    document = userMove(log, document, "a", 20);
    expect(log.refusal("tab", base, ["a"], document)).toBe(queuedWriteTargetChangedMessage("a", document));
  });
});

describe("queuedWriteTargetChangedMessage", () => {
  it("names the changed object and its type, says nothing was written and to run it again", () => {
    const document = documentWith(text("a", 0));
    expect(queuedWriteTargetChangedMessage("a", document)).toBe(
      "The text object \"a\" was changed while the plugin was working; nothing was written. Run it again.");
    expect(queuedWriteTargetChangedMessage("gone", document)).toContain("The object \"gone\" was changed while the plugin was working");
    expect(queuedWriteUnbasedMessage()).toMatch(/nothing was written\. Run it again\.$/);
  });
});

describe("earliestWriteBase", () => {
  it("picks the base with the fewest logged edits on the tab, leaving out bases from other tabs", () => {
    expect(earliestWriteBase("tab", { tabId: "tab", version: 3 }, undefined, { tabId: "tab", version: 1 }))
      .toEqual({ tabId: "tab", version: 1 });
    expect(earliestWriteBase("tab", { tabId: "other", version: 0 }, { tabId: "tab", version: 2 })).toEqual({ tabId: "tab", version: 2 });
    expect(earliestWriteBase("tab", { tabId: "other", version: 0 }, undefined)).toBeUndefined();
  });
});

describe("queuedWriteChangedTargetIds", () => {
  it("lists the existing objects a commit changes or removes, not its insertions or equal copies", () => {
    const before = documentWith(text("a", 0), text("b", 50), text("c", 90));
    let after = applyPatch(structuredClone(before), { op: "moveObject", objectId: "a", x: 5, y: 10 });
    after = applyPatch(after, { op: "removeObject", objectId: "c" });
    after = applyPatch(after, { op: "addObject", pageId: after.pages[0]!.id, object: text("d", 120) });
    expect(queuedWriteChangedTargetIds(before, after)).toEqual(["a", "c"]);
    expect(queuedWriteChangedTargetIds(before, structuredClone(before))).toEqual([]);
  });

  it("lists an object a commit restacks, but not the objects it passed or an insertion that shifts the order", () => {
    const before = documentWith(text("a", 0), text("b", 50), text("c", 90));
    const pageId = before.pages[0]!.id;
    expect(queuedWriteChangedTargetIds(before, applyPatch(before, { op: "setObjectOrder", pageId, objectIds: ["b", "c", "a"] })))
      .toEqual(["a"]);
    const inserted = { ...before, pages: [{ ...before.pages[0]!, objects: [text("new", 0), ...before.pages[0]!.objects] }] };
    expect(queuedWriteChangedTargetIds(before, inserted)).toEqual([]);
  });
});
