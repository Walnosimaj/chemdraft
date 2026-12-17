// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { moleculeToMolfileV2000, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { Molecule } from "openchemlib";
import { HANDLE_AND_DRAW_SESSION_DRIVERS, SESSION_PLATFORMS, moleculeIdentity, mountSessionHost, runSessionDriverContract, sessionDriver, type SessionDriver, type SessionPlatform } from "./sessionDrivers";

function molecule(doc: ChemDraftDocument): MoleculeObject {
  const found = doc.pages.flatMap(page => page.objects).find(object => object.type === "molecule");
  if (!found || found.type !== "molecule") throw new Error("Expected molecule.");
  return found;
}

function canonical(smiles: string): string {
  return Molecule.fromIDCode(Molecule.fromSmiles(smiles).getIDCode()).toIsomericSmiles();
}

function graph(mol: MoleculeObject): string {
  const read = Molecule.fromMolfile(moleculeToMolfileV2000(mol, { kekuleBondOrders: new Map() }).contents);
  return canonical(read.toIsomericSmiles());
}

async function mount(driver: SessionDriver, platform: SessionPlatform) {
  const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
  try { await driver.prepare?.(host); } catch (error) { await host.dispose(); throw error; }
  return host;
}

describe.each(SESSION_PLATFORMS)("session drivers (%s)", platform => {
  describe("contract", () => {
  for (const driver of HANDLE_AND_DRAW_SESSION_DRIVERS) {
    it(driver.id, async () => {
      const result = await runSessionDriverContract(driver, platform);
      expect(result.platform).toBe(platform);
      if (driver.id === "part-drag" || driver.id === "resize-molecule") {
        const before = molecule(result.doc0);
        const after = molecule(result.released);
        expect(moleculeIdentity(result.released, after.id)).toEqual(moleculeIdentity(result.doc0, before.id));
        expect(graph(before)).toBe(canonical("c1ccccc1"));
        expect(graph(after)).toBe(canonical("c1ccccc1"));
      }
      if (driver.id === "bond-draw" || driver.id === "placement-chain-on-atom") {
        expect(graph(molecule(result.released))).toBe(canonical(driver.id === "bond-draw" ? "Cc1ccccc1" : "CCCCCCc1ccccc1"));
      }
      if (driver.id === "placement-bond-on-page") {
        const added = result.released.pages[0].objects[1];
        if (added.type !== "molecule") throw new Error("Expected molecule.");
        expect(graph(added)).toBe(canonical("CC"));
      }
    });
  }
  });
  describe("cancel", () => {
  for (const driver of HANDLE_AND_DRAW_SESSION_DRIVERS) {
    it(driver.id, async () => {
      const host = await mount(driver, platform);
      try {
        const gesture = await driver.begin(host);
        const owner = gesture.captureOwner();
        switch (driver.captureOwnerKind) {
          case "none": expect(owner).toBeUndefined(); break;
          case "page": expect(owner).toBe(host.page()); break;
          case "object":
            expect(owner).toBe(gesture.pressTarget);
            expect(owner?.hasAttribute("data-object-id")).toBe(true);
            break;
          case "handle":
            expect(owner).toBe(gesture.pressTarget);
            expect(owner?.hasAttribute("data-object-id")).toBe(false);
            expect(owner).not.toBe(host.page());
            break;
        }
        if (driver.captureOwnerKind !== "none") expect(owner?.isConnected).toBe(true);
        const target = driver.captureOwnerKind === "none" ? host.page() : owner;
        const before = host.captures.releases.length;
        const foreign = host.captures.foreignReleases.length;
        const drops = host.captures.implicitDrops.length;
        const routed: Array<{ target: EventTarget | null; pointerId: number; connected: boolean }> = [];
        const onCancel = (event: Event) => routed.push({ target: event.target, pointerId: (event as PointerEvent).pointerId,
          connected: event.target instanceof Node && event.target.isConnected });
        host.container.addEventListener("pointercancel", onCancel, true);
        try { await gesture.cancel(); } finally { host.container.removeEventListener("pointercancel", onCancel, true); }
        expect(routed).toEqual([{ target, pointerId: gesture.pointerId, connected: true }]);
        const forPointer = <T extends { pointerId: number },>(records: readonly T[]) => records.filter(record => record.pointerId === gesture.pointerId);
        const releases = forPointer(host.captures.releases.slice(before));
        const implicitDrops = forPointer(host.captures.implicitDrops.slice(drops));
        if (driver.cancelCapture === "explicit") {
          expect(releases).toEqual([{ element: owner, pointerId: gesture.pointerId }]);
          expect(implicitDrops).toEqual([]);
        } else if (driver.cancelCapture === "implicit") {
          expect(releases).toEqual([]);
          expect(implicitDrops).toEqual([{ element: owner, pointerId: gesture.pointerId, cause: "pointercancel" }]);
        } else {
          expect(forPointer(host.captures.sets)).toEqual([]);
          expect(forPointer(host.captures.releases)).toEqual([]);
          expect(forPointer(host.captures.foreignReleases)).toEqual([]);
          expect(forPointer(host.captures.implicitDrops)).toEqual([]);
        }
        expect(forPointer(host.captures.foreignReleases.slice(foreign))).toEqual([]);
        expect(gesture.captureOwner()).toBeUndefined();
        if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector)).toBeNull();
      } finally { await host.dispose(); }
    });
  }
  });
  for (const id of ["corner-radius", "path-edit"]) {
    it(`${id} transfers capture from handle to page`, async () => {
      const host = await mount(sessionDriver(id), platform);
      try {
        const gesture = await sessionDriver(id).begin(host);
        expect(host.captures.sets.filter(record => record.pointerId === gesture.pointerId)).toEqual([
          { element: gesture.pressTarget, pointerId: gesture.pointerId }, { element: host.page(), pointerId: gesture.pointerId }
        ]);
        expect(gesture.captureOwner()).toBe(host.page());
        await gesture.release();
      } finally { await host.dispose(); }
    });
  }
  for (const id of ["freehand", "polyline-draw"]) {
    it(`${id} displays the path and returns to Select`, async () => {
      const driver = sessionDriver(id);
      const host = await mount(driver, platform);
      try {
        const count = host.document().pages[0].objects.length;
        const gesture = await driver.begin(host);
        const selector = id === "freehand" ? "[data-freehand-art-preview-path]" : "[data-polyline-art-preview-path]";
        expect(host.container.querySelector(selector)?.getAttribute("d")).toBe(id === "freehand" ? "M 180 180 L 214 196 L 252 178" : "M 160 140 L 220 168");
        await gesture.release();
        expect(host.document().pages[0].objects).toHaveLength(count + 1);
        expect(host.container.querySelector('[data-active-tool="tool.select"]')).not.toBeNull();
        if (id === "polyline-draw") expect(host.captures.sets).toEqual([]);
      } finally { await host.dispose(); }
    });
  }
  it("two graphic resizes create two entries without opening number entry", async () => {
    const driver = sessionDriver("resize-graphic");
    const host = await mount(driver, platform);
    try {
      for (let i = 0; i < 2; i += 1) {
        const gesture = await driver.begin(host);
        expect(host.container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
        await gesture.release();
        expect(host.container.querySelector('[data-scale-input-popover="true"]')).toBeNull();
      }
      await host.historyStacks({ past: 2, future: 0 });
    } finally { await host.dispose(); }
  });
  it("routes a bond preview to the captured molecule", async () => {
    const driver = sessionDriver("bond-draw");
    const host = await mount(driver, platform);
    try {
      const doc0 = host.document();
      const before = molecule(doc0);
      const atom = before.atoms[0];
      const end = { x: atom.x, y: atom.y - 40 };
      const target = host.objectElement(before.id);
      await host.pointer(target, "pointerdown", atom, 1);
      expect(host.captures.owner(1)).toBe(target);
      await host.pointer(host.page(), "pointermove", end, 1);
      await host.flushFrames();
      expect(host.container.querySelector(".native-freeform-bond-preview")).toBeNull();
      await host.pointerToOwner("pointermove", end, 1);
      await host.flushFrames();
      const preview = host.container.querySelector(".native-freeform-bond-preview");
      expect(preview?.getAttribute("data-freeform-preview-atom-id")).toBe("atom_001");
      const line = preview?.querySelector(".native-bond-freeform-line");
      for (const [attribute, value] of [["x1", 300 - before.x], ["y1", 278 - before.y], ["x2", 300 - before.x], ["y2", 238 - before.y]] as const) {
        expect(Number(line?.getAttribute(attribute))).toBeCloseTo(value, 6);
      }
      await host.pointerToOwner("pointerup", end, 1);
      await host.flushFrames();
      const after = molecule(host.document());
      expect(after.atoms.slice(0, 6)).toEqual(before.atoms);
      expect(after.bonds.slice(0, 6)).toEqual(before.bonds);
      expect(after.atoms).toHaveLength(7);
      expect(after.bonds).toHaveLength(7);
      expect(after.atoms[6]).toMatchObject({ id: "atom_007", element: "C", formalCharge: 0, x: 300, y: 238 });
      expect(after.atoms[6].isotope).toBeUndefined();
      expect(after.atoms[6].markRadicals ?? 0).toBe(0);
      expect(after.bonds[6]).toMatchObject({ id: "bond_007", fromAtomId: "atom_001", toAtomId: "atom_007", order: "single" });
      expect(graph(after)).toBe(canonical("Cc1ccccc1"));
      expect(host.status()).toBe("Placed freeform carbon bond; molecule has 7 atoms");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Add Bond");
      await host.command("edit.redo");
      expect(host.status()).toBe("Redid Add Bond");
    } finally { await host.dispose(); }
  });
  it("previews a page bond on press", async () => {
    const host = await mount(sessionDriver("placement-bond-on-page"), platform);
    try {
      const original = host.document().pages[0].objects[0];
      const dirty = host.dirty();
      await host.pointer(host.page(), "pointerdown", { x: 500, y: 400 }, 1);
      const objects = host.document().pages[0].objects;
      expect(objects).toHaveLength(2);
      expect(objects[0]).toEqual(original);
      const added = objects[1];
      if (added.type !== "molecule") throw new Error("Expected a molecule.");
      expect(added.atoms).toHaveLength(2);
      expect(added.bonds).toHaveLength(1);
      expect(added.atoms[0]).toMatchObject({ id: "atom_001", element: "C", formalCharge: 0 });
      expect(added.atoms[1]).toMatchObject({ id: "atom_002", element: "C", formalCharge: 0 });
      // The press centers the default bond on the press point.
      expect(added.atoms[0].x).toBeCloseTo(490.47372055837116, 6);
      expect(added.atoms[0].y).toBeCloseTo(405.5, 6);
      expect(added.atoms[1].x).toBeCloseTo(509.52627944162884, 6);
      expect(added.atoms[1].y).toBeCloseTo(394.5, 6);
      for (const atom of added.atoms) {
        expect(atom.isotope).toBeUndefined();
        expect(atom.markRadicals ?? 0).toBe(0);
      }
      expect(added.bonds[0]).toMatchObject({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" });
      expect(host.dirty()).toBe(dirty);
      for (const point of [{ x: 540, y: 425 }, { x: 580, y: 450 }]) {
        await host.pointerToOwner("pointermove", point, 1);
        await host.flushFrames();
      }
      await host.pointerToOwner("pointerup", { x: 580, y: 450 }, 1);
      await host.flushFrames();
      const released = host.document().pages[0].objects[1];
      if (released.type !== "molecule") throw new Error("Expected a molecule.");
      expect(released.atoms[0].x).toBe(500);
      expect(released.atoms[0].y).toBe(400);
      expect(released.atoms[1].x).toBeCloseTo(500 + 22 * Math.cos(Math.PI / 6), 6);
      expect(released.atoms[1].y).toBe(411);
    } finally { await host.dispose(); }
  });
  it("previews a chain from its original ring and commits the same graph", async () => {
    const host = await mount(sessionDriver("placement-chain-on-atom"), platform);
    try {
      const doc0 = host.document();
      const ring = molecule(doc0);
      const anchor = ring.atoms.reduce((a, b) => b.x > a.x ? b : a);
      const dirty = host.dirty();
      await host.pointer(host.objectElement(ring.id), "pointerdown", anchor, 1);
      expect(host.captures.owner(1)).toBe(host.objectElement(ring.id));
      const initial = molecule(host.document());
      expect(initial.atoms).toHaveLength(7);
      expect(initial.bonds).toHaveLength(7);
      expect(initial.atoms.slice(0, 6)).toEqual(ring.atoms);
      expect(initial.bonds.slice(0, 6)).toEqual(ring.bonds);
      expect(initial.atoms[6]).toMatchObject({ id: "atom_007", element: "C", formalCharge: 0 });
      expect(initial.atoms[6].isotope).toBeUndefined();
      expect(initial.atoms[6].markRadicals ?? 0).toBe(0);
      expect(initial.bonds[6]).toMatchObject({ id: "bond_007", fromAtomId: "atom_002", toAtomId: "atom_007", order: "single" });
      expect(host.dirty()).toBe(dirty);
      for (let i = 1; i <= 6; i += 1) {
        await host.pointerToOwner("pointermove", { x: anchor.x + 20 * i, y: anchor.y }, 1);
        await host.flushFrames();
        const intermediate = molecule(host.document());
        const count = [7, 8, 9, 10, 11, 12][i - 1];
        expect(intermediate.atoms).toHaveLength(count);
        expect(intermediate.bonds).toHaveLength(count);
        expect(intermediate.atoms.slice(0, 6)).toEqual(ring.atoms);
        expect(intermediate.bonds.slice(0, 6)).toEqual(ring.bonds);
      }
      const preview = molecule(host.document());
      expect(preview.atoms).toHaveLength(12);
      expect(preview.bonds).toHaveLength(12);
      expect(preview.atoms.slice(0, 6)).toEqual(ring.atoms);
      expect(preview.bonds.slice(0, 6)).toEqual(ring.bonds);
      expect(preview.structure).toBe(ring.structure);
      for (let i = 6; i < 12; i += 1) {
        const id = String(i + 1).padStart(3, "0");
        const previous = i === 6 ? "002" : String(i).padStart(3, "0");
        expect(preview.atoms[i]).toMatchObject({ id: `atom_${id}`, element: "C", formalCharge: 0 });
        expect(preview.atoms[i].isotope).toBeUndefined();
        expect(preview.atoms[i].markRadicals ?? 0).toBe(0);
        expect(preview.bonds[i]).toMatchObject({ id: `bond_${id}`, fromAtomId: `atom_${previous}`, toAtomId: `atom_${id}`, order: "single" });
      }
      expect(host.dirty()).toBe(dirty);
      await host.pointerToOwner("pointerup", { x: anchor.x + 120, y: anchor.y }, 1);
      await host.flushFrames();
      const after = molecule(host.document());
      expect(after.atoms).toEqual(preview.atoms);
      expect(after.bonds).toEqual(preview.bonds);
      expect(canonical(after.structure)).toBe(canonical("CCCCCCc1ccccc1"));
      expect(host.dirty()).toBe(true);
      expect(host.status()).toBe("Inserted carbon chain");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });
});

describe("handle and draw drivers", () => {
  it("registers the twelve drivers in order", () => {
    expect(HANDLE_AND_DRAW_SESSION_DRIVERS.map(driver => driver.id)).toEqual(["part-drag", "resize-molecule", "rotate-graphic", "resize-graphic", "tilt-graphic", "corner-radius", "path-edit", "bond-draw", "placement-chain-on-atom", "placement-bond-on-page", "freehand", "polyline-draw"]);
  });
});
