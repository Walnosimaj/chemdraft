// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument, type ChemDraftDocument, type DocumentHistory } from "@chemdraft/chem-core";
import { recordHistoryEntry } from "../documentHistoryBudget";
import {
  ASSISTANT_PARKED_WRITE,
  DIALOG_PARKED_WRITE,
  PARKED_TAB_WRITE_REFUSALS,
  requireParkedTabWrite,
  writeParkedTabHistory,
  type ParkedTabStore
} from "./parkedTabWrite";

type Snapshot = {
  history: DocumentHistory;
  file: { path: string; dirty: boolean };
  parts: string[];
  status: string;
  viewport: { scale: number };
};

let a: ChemDraftDocument;
let b: ChemDraftDocument;
let c: ChemDraftDocument;
let n: ChemDraftDocument;
let S0: Snapshot;
let S1: Snapshot;
let calls: string[];
let snapshots: Map<string, Snapshot>;
let store: ParkedTabStore<Snapshot>;

beforeEach(() => {
  a = createEmptyDocument({ title: "t", now: "2026-09-26T00:00:00.000Z" });
  b = createEmptyDocument({ title: "t", now: "2026-09-26T00:00:00.000Z" });
  c = createEmptyDocument({ title: "t", now: "2026-09-26T00:00:00.000Z" });
  n = createEmptyDocument({ title: "t", now: "2026-09-26T00:00:00.000Z" });
  S0 = {
    history: { past: [a], present: b, future: [c] },
    file: { path: "drawing.cdxml", dirty: false },
    parts: ["kept"],
    status: "old",
    viewport: { scale: 2 }
  };
  S1 = { ...S0, status: "stale" };
  calls = [];
  snapshots = new Map([["t1", S1], ["t2", S0]]);
  store = {
    isShowing(tabId) {
      calls.push(`isShowing ${tabId}`);
      return tabId === "t1";
    },
    read(tabId) {
      calls.push(`read ${tabId}`);
      return snapshots.get(tabId);
    },
    write(tabId, snapshot) {
      calls.push(`write ${tabId}`);
      snapshots.set(tabId, snapshot);
    },
    notifyUserEdit(tabId) {
      calls.push(`notifyUserEdit ${tabId}`);
    },
    markNonPristine(tabId) {
      calls.push(`markNonPristine ${tabId}`);
    },
    requestAutosave() {
      calls.push("requestAutosave");
    }
  };
});

const U = (history: DocumentHistory): DocumentHistory => {
  calls.push("update");
  return recordHistoryEntry(history, history.present, n);
};

function expectRecordedHistory(history: DocumentHistory): void {
  expect(history.past).toHaveLength(2);
  expect(history.past[0]).toBe(a);
  expect(history.past[1]).toBe(b);
  expect(history.present).toBe(n);
  expect(history.future).toEqual([]);
  expect(history.future).not.toBe(S0.history.future);
}

function captureS0() {
  return {
    values: structuredClone(S0),
    history: S0.history,
    past: S0.history.past,
    pastEntry: S0.history.past[0],
    present: S0.history.present,
    future: S0.history.future,
    futureEntry: S0.history.future[0],
    parts: S0.parts,
    viewport: S0.viewport
  };
}

function expectS0Untouched(original: ReturnType<typeof captureS0>): void {
  expect(S0.history).toBe(original.history);
  expect(S0.history.past).toBe(original.past);
  expect(S0.history.past[0]).toBe(original.pastEntry);
  expect(S0.history.present).toBe(original.present);
  expect(S0.history.future).toBe(original.future);
  expect(S0.history.future[0]).toBe(original.futureEntry);
  expect(S0.parts).toBe(original.parts);
  expect(S0.viewport).toBe(original.viewport);
  expect(S0).toEqual(original.values);
}

describe("writeParkedTabHistory", () => {
  it("a. records a dialog entry, applies fields and announces the write", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t2", { entry: b, present: n }, { status: "Done" }, DIALOG_PARKED_WRITE);

    expect(outcome).toBe("written");
    expect(calls).toEqual([
      "isShowing t2", "read t2", "notifyUserEdit t2", "write t2", "markNonPristine t2", "requestAutosave"
    ]);
    const written = snapshots.get("t2")!;
    expectRecordedHistory(written.history);
    expect(written.file).toEqual({ path: "drawing.cdxml", dirty: true });
    expect(S0.file.dirty).toBe(false);
    expect(written.parts).toBe(S0.parts);
    expect(written.viewport).toBe(S0.viewport);
    expect(written.status).toBe("Done");
    expect(Object.keys(written).sort()).toEqual(Object.keys(S0).sort());
    expectS0Untouched(original);
  });

  it("b. records an assistant update, announcing it without logging a user edit", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t2", { update: U }, { parts: [] }, ASSISTANT_PARKED_WRITE);

    expect(outcome).toBe("written");
    expect(calls).toEqual(["isShowing t2", "read t2", "update", "write t2", "markNonPristine t2", "requestAutosave"]);
    const written = snapshots.get("t2")!;
    expectRecordedHistory(written.history);
    expect(written.parts).toEqual([]);
    expect(written.parts).not.toBe(S0.parts);
    expect(written.viewport).toBe(S0.viewport);
    expect(written.status).toBe("old");
    expect(written.file).toEqual({ path: "drawing.cdxml", dirty: true });
    expectS0Untouched(original);
  });

  it("c. records a dialog update and announces the write", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t2", { update: U }, { status: "Done" }, DIALOG_PARKED_WRITE);

    expect(outcome).toBe("written");
    expect(calls).toEqual([
      "isShowing t2", "read t2", "notifyUserEdit t2", "update", "write t2", "markNonPristine t2", "requestAutosave"
    ]);
    const written = snapshots.get("t2")!;
    expectRecordedHistory(written.history);
    expect(written.file).toEqual({ path: "drawing.cdxml", dirty: true });
    expect(written.parts).toBe(S0.parts);
    expect(written.viewport).toBe(S0.viewport);
    expect(written.status).toBe("Done");
    expectS0Untouched(original);
  });

  it("d. leaves the snapshot unchanged when an assistant update returns its input", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t2", {
      update: history => {
        calls.push("update");
        return history;
      }
    }, { parts: [] }, ASSISTANT_PARKED_WRITE);

    expect(outcome).toBe("unchanged");
    expect(calls).toEqual(["isShowing t2", "read t2", "update"]);
    expect(snapshots.get("t2")).toBe(S0);
    expectS0Untouched(original);
  });

  it("e. refuses the showing tab before reading or changing its stale snapshot", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t1", { entry: b, present: n }, {}, DIALOG_PARKED_WRITE);

    expect(outcome).toBe("showing");
    expect(calls).toEqual(["isShowing t1"]);
    expect(snapshots.size).toBe(2);
    expect(snapshots.get("t1")).toBe(S1);
    expect(snapshots.get("t2")).toBe(S0);
    expectS0Untouched(original);
  });

  it("f. reports a missing tab without changing the map", () => {
    const original = captureS0();
    const outcome = writeParkedTabHistory(store, "t3", { entry: b, present: n }, {}, DIALOG_PARKED_WRITE);

    expect(outcome).toBe("missing");
    expect(calls).toEqual(["isShowing t3", "read t3"]);
    expect(snapshots.size).toBe(2);
    expect(snapshots.get("t1")).toBe(S1);
    expect(snapshots.get("t2")).toBe(S0);
    expectS0Untouched(original);
  });

  it("g. requires a written or unchanged outcome and names each refusal", () => {
    expect(requireParkedTabWrite("written")).toBe("written");
    expect(requireParkedTabWrite("unchanged")).toBe("unchanged");
    expect(() => requireParkedTabWrite("showing")).toThrowError(
      new Error("The drawing is now showing; the change was not applied. Try again.")
    );
    expect(() => requireParkedTabWrite("missing")).toThrowError(
      new Error("The originating drawing is unavailable.")
    );
  });

  it("h. keeps dialog and assistant rules distinct", () => {
    expect(DIALOG_PARKED_WRITE).toEqual({ notifyUserEdit: true, announce: true });
    expect(ASSISTANT_PARKED_WRITE).toEqual({ notifyUserEdit: false, announce: true });
    expect(PARKED_TAB_WRITE_REFUSALS).toEqual({
      showing: "The drawing is now showing; the change was not applied. Try again.",
      missing: "The originating drawing is unavailable."
    });
  });
});
