// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { Molecule } from "openchemlib";
import { moleculeToMolfileV2000 } from "@chemdraft/chem-core";
import { moleculeIdentity, SESSION_PLATFORMS, sessionDriver, type SessionHost } from "./sessionDrivers";
import { chemistryOf, expectHeld, expectHistory, expectQuiet, expectReleased, expectSameChemistry,
  keyWitnessed, readState, sendToOwnerWitnessed, sendWitnessed, withSessionHost } from "./sessionAssertions";

async function using(id: string, run: (host: SessionHost) => Promise<void>) {
  const driver = sessionDriver(id);
  await withSessionHost({ document: driver.document(), platform: "macos", tool: driver.tool }, async host => {
    await driver.prepare?.(host);
    await run(host);
  });
}

function pointerEvent(type: string, pointerId: number) {
  const event = new MouseEvent(type, { bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

describe("withSessionHost", () => {
  it("returns the callback value and disposes after an error", async () => {
    const driver = sessionDriver("marquee");
    const options = { document: driver.document(), platform: "macos" as const };
    const error = new Error("callback");
    await expect(withSessionHost(options, () => { throw error; })).rejects.toBe(error);
    expect(await withSessionHost(options, () => 42)).toBe(42);
  });
  it("preserves a callback error even if disposal fails", async () => {
    const driver = sessionDriver("marquee");
    const error = new Error("callback");
    await expect(withSessionHost({ document: driver.document(), platform: "macos" }, host => {
      const dispose = host.dispose;
      host.dispose = async () => { await dispose(); throw new Error("dispose"); };
      throw error;
    })).rejects.toBe(error);
  });
});

describe("expectHeld", () => {
  it("checks page, missing and wrong kinds", async () => using("marquee", async host => {
    expect(expectHeld(host, 8, "none")).toBeUndefined();
    expect(() => expectHeld(host, 8, "page")).toThrow();
    const gesture = await sessionDriver("marquee").begin(host, { pointerId: 8 });
    expect(expectHeld(host, 8, "page")).toBe(host.page());
    expect(() => expectHeld(host, 8, "object")).toThrow();
    expect(() => expectHeld(host, 8, "none")).toThrow();
    await gesture.release();
    expect(() => expectHeld(host, 8, "none")).toThrow();
    host.page().setPointerCapture(13);
    host.captures.reset();
    expect(() => expectHeld(host, 13, "page")).toThrow();
    expect(() => expectHeld(host, 13, "none")).toThrow();
  }));
  it("checks object and handle owners", async () => {
    for (const id of ["object-drag-graphic", "mechanism-handle"]) await using(id, async host => {
      const gesture = await sessionDriver(id).begin(host);
      expect(expectHeld(host, gesture.pointerId, id === "mechanism-handle" ? "handle" : "object")).toBe(gesture.captureOwner());
    });
  });
  it("rejects a detached owner", async () => using("object-drag-graphic", async host => {
    const gesture = await sessionDriver("object-drag-graphic").begin(host);
    const owner = expectHeld(host, gesture.pointerId, "object")!;
    const parent = owner.parentNode!;
    const next = owner.nextSibling;
    parent.removeChild(owner);
    try { expect(host.page().isConnected).toBe(true); expect(() => expectHeld(host, gesture.pointerId, "object")).toThrow(); }
    finally { parent.insertBefore(owner, next); }
  }));
});

describe("expectReleased", () => {
  it("distinguishes held, never captured and wrong ending", async () => using("marquee", async host => {
    expect(() => expectReleased(host, 99, "any")).toThrow();
    const page = host.page();
    page.setPointerCapture(9);
    expect(() => expectReleased(host, 9, "any")).toThrow();
    await host.pointer(page, "pointerup", { x: 0, y: 0 }, 9);
    expect(() => expectReleased(host, 9, "pointercancel")).toThrow();
    expect(expectReleased(host, 9, "pointerup")).toBe(page);
    expect(expectReleased(host, 9, "any")).toBe(page);
    page.setPointerCapture(9);
    expect(() => expectReleased(host, 9, "any")).toThrow();
    expect(() => expectReleased(host, 9, "pointerup")).toThrow();
    page.setPointerCapture(10); page.releasePointerCapture(10);
    expect(expectReleased(host, 10, "release")).toBe(page);
    page.setPointerCapture(11); await host.loseCapture(11);
    expect(expectReleased(host, 11, "lost")).toBe(page);
    page.setPointerCapture(12); await host.pointer(page, "pointercancel", { x: 0, y: 0 }, 12);
    expect(expectReleased(host, 12, "pointercancel")).toBe(page);
  }));
});

describe("sendWitnessed", () => {
  it("rejects duplicate deliveries", async () => using("marquee", async host => {
    host.pointer = async (target, type, _point, pointerId) => { await act(async () => {
      for (let i = 0; i < 2; i++) target.dispatchEvent(pointerEvent(type, pointerId));
    }); };
    await expect(sendWitnessed(host, host.page(), "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
  }));
  it("rejects delivery to another connected element", async () => using("marquee", async host => {
    const other = document.createElement("div"); host.container.append(other);
    host.pointer = async (_target, type, _point, pointerId) => { await act(async () => { other.dispatchEvent(pointerEvent(type, pointerId)); }); };
    await expect(sendWitnessed(host, host.page(), "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
  }));
  it("witnesses delivery and rejects a detached target before sending", async () => using("marquee", async host => {
    expect(await sendWitnessed(host, host.page(), "pointermove", { x: 1, y: 2 }, 4)).toEqual({ defaultPrevented: false });
    const detached = document.createElement("div");
    let calls = 0;
    detached.addEventListener("pointermove", () => { calls++; });
    await expect(sendWitnessed(host, detached, "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
    expect(calls).toBe(0);
    host.pointer = async () => {};
    await expect(sendWitnessed(host, host.page(), "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
  }));
});

describe("sendToOwnerWitnessed", () => {
  it("rejects duplicate deliveries", async () => using("marquee", async host => {
    host.pointerToOwner = async (type, _point, pointerId) => { await act(async () => {
      for (let i = 0; i < 2; i++) host.page().dispatchEvent(pointerEvent(type, pointerId));
    }); };
    await expect(sendToOwnerWitnessed(host, "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
  }));
  it("rejects delivery to another connected element", async () => using("marquee", async host => {
    const other = document.createElement("div"); host.container.append(other);
    host.pointerToOwner = async (type, _point, pointerId) => { await act(async () => { other.dispatchEvent(pointerEvent(type, pointerId)); }); };
    await expect(sendToOwnerWitnessed(host, "pointermove", { x: 0, y: 0 }, 4)).rejects.toThrow();
  }));
  it("routes to the owner and then to the page", async () => using("object-drag-graphic", async host => {
    const gesture = await sessionDriver("object-drag-graphic").begin(host);
    const owner = gesture.captureOwner();
    const rectangle = host.document().pages.flatMap(page => page.objects).find(object => object.type === "graphic")!;
    expect(owner).toBe(host.objectElement(rectangle.id));
    expect(owner).not.toBe(host.page());
    expect((await sendToOwnerWitnessed(host, "pointermove", gesture.end, gesture.pointerId)).target).toBe(owner);
    await gesture.release();
    expect((await sendToOwnerWitnessed(host, "pointermove", gesture.end, gesture.pointerId)).target).toBe(host.page());
    host.pointerToOwner = async () => {};
    await expect(sendToOwnerWitnessed(host, "pointermove", gesture.end, gesture.pointerId)).rejects.toThrow();
  }));
});

describe("keyWitnessed", () => {
  it("rejects a matching keydown at a different connected element", async () => using("marquee", async host => {
    const other = document.createElement("div"); host.container.append(other);
    host.key = async key => { await act(async () => { other.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); };
    await expect(keyWitnessed(host, "Shift")).rejects.toThrow();
  }));
  it("rejects duplicate matching keydowns", async () => using("marquee", async host => {
    host.key = async key => {
      const target = document.activeElement ?? document.body;
      await act(async () => { for (let i = 0; i < 2; i++) target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    };
    await expect(keyWitnessed(host, "Shift")).rejects.toThrow();
  }));
  for (const platform of SESSION_PLATFORMS) it(`reports claimed and unclaimed keys on ${platform}`, async () => {
    const driver = sessionDriver("object-drag-graphic");
    await withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => {
      await host.command("layout.rotate90");
      host.container.querySelector<HTMLElement>(".canvas-region")!.focus();
      expect((await keyWitnessed(host, "z", { code: "KeyZ", ...(platform === "macos" ? { metaKey: true } : { ctrlKey: true }) })).defaultPrevented).toBe(true);
      expect((await keyWitnessed(host, "Shift", { code: "ShiftLeft", shiftKey: true })).defaultPrevented).toBe(false);
      host.key = async () => {};
      await expect(keyWitnessed(host, "z")).rejects.toThrow();
    });
  });
});

describe("readState", () => {
  it("reads the current tab and state", async () => using("marquee", async host => {
    expect(readState(host)).toEqual({ tabId: host.activeTabId(), document: host.document(), status: host.status(), dirty: host.dirty(), canUndo: host.canUndo(), canRedo: host.canRedo() });
  }));
});

describe("expectHistory", () => {
  it("walks labels and returns the original reading and document", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    const original = readState(host);
    const result = await expectHistory(host, { past: 1, future: 0, undo: ["Undid Rotate 90° Clockwise"], redo: ["Redid Rotate 90° Clockwise"] });
    expect(result.before).toEqual(original);
    expect(host.document()).toEqual(original.document);
    expect(result.stacks.past).toHaveLength(1);
  }));
  it("rejects wrong past and future depths", async () => {
    await using("marquee", async host => { await expect(expectHistory(host, { past: 1, future: 0 })).rejects.toThrow(); });
    await using("marquee", async host => { await expect(expectHistory(host, { past: 0, future: 1 })).rejects.toThrow(); });
  });
  it("rejects a wrong label", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    await expect(expectHistory(host, { past: 1, future: 0, undo: ["wrong"] })).rejects.toThrow();
  }));
  it("rejects a wrong Redo label", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    await expect(expectHistory(host, { past: 1, future: 0, undo: ["Undid Rotate 90° Clockwise"], redo: ["wrong"] })).rejects.toThrow();
  }));
  it("rejects more Undo labels than past entries", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    const command = host.command;
    let calls = 0;
    host.command = async id => { calls++; await command(id); };
    await expect(expectHistory(host, { past: 1, future: 0, undo: ["Undid Rotate 90° Clockwise", "Undid Rotate 90° Clockwise"] })).rejects.toThrow();
    expect(calls).toBe(0);
  }));
  it("rejects different Undo and Redo list lengths", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    const command = host.command;
    let calls = 0;
    host.command = async id => { calls++; await command(id); };
    await expect(expectHistory(host, { past: 1, future: 0, undo: ["Undid Rotate 90° Clockwise"], redo: ["Redid Rotate 90° Clockwise", "Redid Rotate 90° Clockwise"] })).rejects.toThrow();
    expect(calls).toBe(0);
  }));
  it("walks two different entries in order", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    const gesture = await sessionDriver("object-drag-graphic").begin(host);
    await gesture.release();
    const undo = ["Undid last document change", "Undid Rotate 90° Clockwise"];
    const redo = ["Redid Rotate 90° Clockwise", "Redid document change"];
    await expectHistory(host, { past: 2, future: 0, undo, redo });
    await expect(expectHistory(host, { past: 2, future: 0, undo: [...undo].reverse(), redo })).rejects.toThrow();
  }));
  it("rejects a document not restored after the walk", async () => using("object-drag-graphic", async host => {
    await host.command("layout.rotate90");
    const command = host.command;
    host.command = async id => { if (id !== "edit.redo") await command(id); };
    await expect(expectHistory(host, { past: 1, future: 0, undo: ["Undid Rotate 90° Clockwise"] })).rejects.toThrow();
  }));
  it("passes through the held capture error", async () => using("marquee", async host => {
    await sessionDriver("marquee").begin(host, { pointerId: 42 });
    await expect(expectHistory(host, { past: 0, future: 0 })).rejects.toThrow("historyStacks walks history; pointer 42 is still captured.");
  }));
});

describe("expectQuiet", () => {
  it("detects and clears a marquee preview", async () => using("marquee", async host => {
    const driver = sessionDriver("marquee");
    const gesture = await driver.begin(host);
    expect(() => expectQuiet(host, { absent: [driver.previewSelector!] })).toThrow();
    await gesture.release();
    expectQuiet(host, { absent: [driver.previewSelector!] });
  }));
  it("checks both readouts and permits ignoring them", async () => using("rotate-molecule", async host => {
    const gesture = await sessionDriver("rotate-molecule").begin(host);
    expect(host.container.querySelector('[data-rotate-readout="true"]')).not.toBeNull();
    expect(() => expectQuiet(host)).toThrow();
    expectQuiet(host, { readouts: "ignore" });
    await gesture.release();
  }));
  it("detects an object resize readout", async () => using("marquee", async host => {
    const element = document.createElement("div"); element.setAttribute("data-object-resize-readout", "true"); host.container.append(element);
    try { expect(() => expectQuiet(host)).toThrow(); expectQuiet(host, { readouts: "ignore" }); }
    finally { element.remove(); }
    expectQuiet(host);
  }));
});

describe("chemistryOf", () => {
  it("reads molecules on both pages", () => {
    const doc = structuredClone(sessionDriver("object-drag-molecule").document());
    const molecule = doc.pages[0].objects.find(object => object.type === "molecule")!;
    if (molecule.type !== "molecule") throw new Error("missing molecule");
    const copy = { ...structuredClone(molecule), id: "second-molecule" };
    doc.pages.push({ ...structuredClone(doc.pages[0]), id: "second-page", objects: [copy] });
    const chemistry = chemistryOf(doc);
    expect(chemistry.moleculeIds).toEqual(["mol_template_001", "second-molecule"]);
    for (const id of chemistry.moleculeIds) expect(chemistry.molecules[id]).toStrictEqual(moleculeIdentity(doc, id));
    expect(chemistry.molecules["mol_template_001"]).toStrictEqual({
      objectId: "mol_template_001", atomCount: 6, bondCount: 6,
      elements: ["C", "C", "C", "C", "C", "C"], formalCharges: [0, 0, 0, 0, 0, 0],
      bondOrders: ["double", "single", "double", "single", "double", "single"], structure: "C1=CC=CC=C1",
      atoms: [
        { id: "atom_001", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
        { id: "atom_002", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
        { id: "atom_003", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
        { id: "atom_004", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
        { id: "atom_005", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
        { id: "atom_006", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
      ],
      bonds: [
        { id: "bond_001", order: "double", fromAtomId: "atom_001", toAtomId: "atom_002" },
        { id: "bond_002", order: "single", fromAtomId: "atom_002", toAtomId: "atom_003" },
        { id: "bond_003", order: "double", fromAtomId: "atom_003", toAtomId: "atom_004" },
        { id: "bond_004", order: "single", fromAtomId: "atom_004", toAtomId: "atom_005" },
        { id: "bond_005", order: "double", fromAtomId: "atom_005", toAtomId: "atom_006" },
        { id: "bond_006", order: "single", fromAtomId: "atom_006", toAtomId: "atom_001" },
      ],
    });
    expect(chemistry.molecules[copy.id]).toEqual({ ...chemistry.molecules[molecule.id], objectId: copy.id });
    const canonical = (smiles: string) => Molecule.fromIDCode(Molecule.fromSmiles(smiles).getIDCode()).toIsomericSmiles();
    const graph = Molecule.fromMolfile(moleculeToMolfileV2000(molecule, { kekuleBondOrders: new Map() }).contents);
    expect(canonical(graph.toIsomericSmiles())).toBe(canonical("c1ccccc1"));
  });
  it("reads the molecules of a mounted document", async () => using("object-drag-molecule", async host => {
    const chemistry = chemistryOf(host.document());
    expect(chemistry.moleculeIds).toEqual(["mol_template_001"]);
    expect(chemistry.molecules["mol_template_001"]).toStrictEqual(moleculeIdentity(host.document(), "mol_template_001"));
  }));
});

describe("expectSameChemistry", () => {
  it("rejects changed, removed and added molecules unless declared", async () => using("object-drag-molecule", async host => {
    const baseline = host.document();
    const id = chemistryOf(baseline).moleculeIds[0];
    const changed = structuredClone(baseline);
    const molecule = changed.pages.flatMap(page => page.objects).find(object => object.id === id);
    if (!molecule || molecule.type !== "molecule") throw new Error("missing molecule");
    molecule.atoms[0].formalCharge += 1;
    expect(() => expectSameChemistry(changed, baseline)).toThrow();
    expectSameChemistry(changed, baseline, { changed: [id] });
    const removed = structuredClone(baseline);
    for (const page of removed.pages) page.objects = page.objects.filter(object => object.id !== id);
    expect(() => expectSameChemistry(removed, baseline)).toThrow();
    expect(() => expectSameChemistry(removed, baseline, { changed: [id] })).toThrow();
    expectSameChemistry(removed, baseline, { removed: [id] });
    const added = structuredClone(baseline);
    added.pages[0].objects.push({ ...structuredClone(molecule), id: "added" });
    expect(() => expectSameChemistry(added, baseline)).toThrow();
    expect(expectSameChemistry(added, baseline, { added: 1 })).toEqual(["added"]);
    added.pages[0].objects.push({ ...structuredClone(molecule), id: "z-added" }, { ...structuredClone(molecule), id: "a-added" });
    expect(expectSameChemistry(added, baseline, { added: 3 })).toEqual(["a-added", "added", "z-added"]);
    expect(() => expectSameChemistry(baseline, baseline, { removed: [id] })).toThrow();
    expectSameChemistry(baseline, baseline);
  }));
});
