import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import {
  isDativeBond, moleculeToMolfileV2000, undo, type ChemDraftDocument, type MoleculeBond, type MoleculeObject, type ViewMatrix
} from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile } from "@chemdraft/ocl-adapter";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { bondDrawingToolCommandId } from "./commands";
import { doubleBondGestureCycle } from "./doubleBondCycle";
import {
  applyFreeformSingleBondToolAtPoint, applyMoleculeBondStereo, applyNativeBondDisplayStyleTarget,
  applyNativeMoleculeBondOrderValueTarget, applyNativeTemplateToolAtTarget, applySingleBondToolAtPoint,
  cleanUpNativeMolecules2d, createNativeSavePayload, createPhase4Document, createSelectionClipboardPayload,
  duplicateSelectedDocumentObjects, flattenSpunMolecule, getSelectedMolecule, nativeBondEditStatus, nativeBondOrderEditStatus,
  nativeBondOrderForToolCommand, nativeBondOrderTargetRefusal, nativeBondStereoForToolCommand, nativeBondStyleForToolCommand,
  openNativeDocument, parseSelectionClipboardPayload, pasteSelectionClipboardPayload, resizeNativeMoleculeObject,
  rotateSelectedDocumentObjects90, serializeSelectionClipboardPayload, type NativeBondOrderTarget, type NativeBondToolOptions
} from "./documentWorkflow";
import { nativeBondToolStatusLabel, nativePlacementStatusLabel } from "./documentWindow/status/placementStatusText";
import { saveDrawingSettings } from "./drawingSettings";
import { MemoryStorage } from "./testSupport/memoryStorage";

const style = "dashed-second-line" as const;
const toolId = bondDrawingToolCommandId("double", "dashed");
const tool: NativeBondToolOptions = {
  bondOrder: nativeBondOrderForToolCommand(toolId),
  bondStereo: nativeBondStereoForToolCommand(toolId),
  bondStyle: nativeBondStyleForToolCommand(toolId) as "dashed-second-line"
};

beforeEach(() => vi.stubGlobal("localStorage", new MemoryStorage()));
afterEach(() => vi.unstubAllGlobals());

const moleculeOf = (document: ChemDraftDocument) => getSelectedMolecule(document)!;
const target = (molecule: MoleculeObject, bond: MoleculeBond): NativeBondOrderTarget => ({
  objectId: molecule.id, kind: "bond", bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
});
const canonical = (molecule: MoleculeObject) => Molecule.fromMolfile(
  moleculeToMolfileV2000(molecule, { fromDocFrame: true, kekuleBondOrders: new Map() }).contents).getIDCode();
const bondById = (document: ChemDraftDocument, id: string) => moleculeOf(document).bonds.find(bond => bond.id === id)!;

/** Butane drawn with the Single Bond tool: three single bonds, the middle one `bond_002`. */
function butane(): ChemDraftDocument {
  let document = applySingleBondToolAtPoint(createPhase4Document("Dashed double"), { x: 300, y: 300 });
  for (let index = 0; index < 2; index += 1) document = applySingleBondToolAtPoint(document, moleculeOf(document).atoms.at(-1)!);
  expect(moleculeOf(document).bonds).toHaveLength(3);
  return document;
}

/** Butane with its middle bond made `order` (and its display set) through the ordinary tools. */
function withMiddle(order: "double" | "triple", display?: MoleculeBond["display"], stereo?: "either"): ChemDraftDocument {
  const document = butane();
  const molecule = moleculeOf(document);
  const changed = applyNativeMoleculeBondOrderValueTarget(document, target(molecule, molecule.bonds[1]!), order, stereo);
  if (!display) return changed;
  const next = moleculeOf(changed);
  return applyNativeBondDisplayStyleTarget(changed, target(next, next.bonds[1]!), display.bondStyle!);
}

function clickWithTool(document: ChemDraftDocument, bondId: string): ChemDraftDocument {
  const molecule = moleculeOf(document);
  const bondTarget = target(molecule, molecule.bonds.find(bond => bond.id === bondId)!);
  return doubleBondGestureCycle(document, bondTarget, "double", undefined, undefined, style)?.document
    ?? applyNativeMoleculeBondOrderValueTarget(document, bondTarget, "double", undefined, style);
}

describe("the one-line-dashed double bond tool", () => {
  it("maps to a double bond with the dashed-second-line style", () => {
    expect(tool).toEqual({ bondOrder: "double", bondStereo: undefined, bondStyle: style });
  });

  it("places one on an empty page, by click and by drag, and reopens it", () => {
    const placed = applySingleBondToolAtPoint(createPhase4Document("Place"), { x: 300, y: 300 }, tool);
    expect(moleculeOf(placed).bonds).toEqual([expect.objectContaining({ order: "double", display: expect.objectContaining({ bondStyle: style }) })]);
    const reopened = openNativeDocument(createNativeSavePayload(placed).contents).document!;
    expect(reopened.pages[0]!.objects).toEqual(placed.pages[0]!.objects);
    expect(reopened.minAppVersion).toBe("1.2.6");
    const seed = applySingleBondToolAtPoint(createPhase4Document("Grow"), { x: 300, y: 300 });
    const source = moleculeOf(seed).atoms[1]!;
    for (const grown of [applySingleBondToolAtPoint(seed, source, tool),
      applyFreeformSingleBondToolAtPoint(seed, moleculeOf(seed).id, source.id, { x: source.x + 40, y: source.y }, tool)]) {
      const bonds = moleculeOf(grown).bonds;
      expect(bonds[0]).toEqual(moleculeOf(seed).bonds[0]);
      expect(bonds[1]).toMatchObject({ order: "double", display: { bondStyle: style } });
      expect(bonds[1]).not.toHaveProperty("stereo");
    }
  });

  it("honors the centered default double bond preference and keeps the style", () => {
    saveDrawingSettings({ defaultDoubleBond: "centred" });
    const placed = moleculeOf(applySingleBondToolAtPoint(createPhase4Document("Centered"), { x: 300, y: 300 }, tool));
    expect(placed.bonds[0]!.display).toEqual({ bondStyle: style, doubleBondSide: "center" });
  });

  it("has the chemistry of a plain double bond: formula, hydrogens, mass, SMILES and E/Z", () => {
    const plain = moleculeOf(withMiddle("double"));
    const dashed = moleculeOf(clickWithTool(withMiddle("double"), plain.bonds[1]!.id));
    expect(dashed.bonds[1]!.display?.bondStyle).toBe(style);
    expect(dashed.chemistry).toEqual(plain.chemistry);
    expect(dashed.chemistry?.formula).toBe("C4H8");
    expect(dashed.structure).toBe(plain.structure);
    expect(canonical(dashed)).toBe(canonical(plain));
    const molfile = (molecule: MoleculeObject) => moleculeToMolfileV2000(molecule, { fromDocFrame: true, kekuleBondOrders: new Map() }).contents;
    expect(perceiveDoubleBondStereoFromMolfile(molfile(dashed))).toEqual(perceiveDoubleBondStereoFromMolfile(molfile(plain)));
    expect(dashed.bonds.some(isDativeBond)).toBe(false);
  });

  it.each([
    ["single", () => butane()],
    ["triple", () => withMiddle("triple")],
    ["plain double", () => withMiddle("double")],
    ["bold double", () => withMiddle("double", { bondStyle: "bold" })],
    ["both-lines-dashed double", () => {
      const document = withMiddle("double");
      const molecule = moleculeOf(document);
      // The dative style tool refuses a double bond, so give it the imported both-lines style directly.
      return applyNativeBondDisplayStyleTarget(document, target(molecule, molecule.bonds[1]!), "dashed") === document
        ? { ...document, pages: [{ ...document.pages[0]!, objects: document.pages[0]!.objects.map(object => object.id !== molecule.id ? object
          : { ...molecule, bonds: molecule.bonds.map((bond, index) => index === 1 ? { ...bond, display: { ...bond.display, bondStyle: "dashed" as const } } : bond) }) }] }
        : document;
    }],
    ["crossed double", () => withMiddle("double", undefined, "either")]
  ])("makes a clicked %s bond a double bond with one line dashed, in one undoable step", (_name, make) => {
    const document = make();
    const before = moleculeOf(document).bonds[1]!;
    const after = clickWithTool(document, before.id);
    const bond = bondById(after, before.id);
    expect(bond).toMatchObject({ order: "double", display: { bondStyle: style } });
    expect(bond).not.toHaveProperty("stereo");
    if (before.order === "double" && before.stereo === undefined) {
      expect(bond.display?.doubleBondSide).toBe(before.display?.doubleBondSide);
    }
    expect(moleculeOf(after).chemistry?.formula).toBe("C4H8");
    expect(undo({ past: [document], present: after, future: [] }).present).toBe(document);
    expect(nativeBondOrderEditStatus(document, target(moleculeOf(document), before), "double", style, "Set bond"))
      .toBe("Set bond to a double bond with one line dashed");
  });

  it("cycles left, center and right on a bond that already has the style, keeping it", () => {
    const start = clickWithTool(withMiddle("double"), "bond_002");
    const drawn = (document: ChemDraftDocument) => renderedDoubleBondSide(moleculeOf(document), bondById(document, "bond_002"));
    const seen = [drawn(start)];
    let document = start;
    for (let step = 0; step < 3; step += 1) {
      const next = clickWithTool(document, "bond_002");
      expect(next).not.toBe(document);
      expect(bondById(next, "bond_002").display?.bondStyle).toBe(style);
      expect(moleculeOf(next).chemistry).toEqual(moleculeOf(document).chemistry);
      seen.push(drawn(next));
      document = next;
    }
    expect(new Set(seen)).toEqual(new Set(["left", "center", "right"]));
    expect(nativeBondOrderTargetRefusal(start, target(moleculeOf(start), bondById(start, "bond_002")), "double", style))
      .toBe("Bond is already a double bond with one line dashed");
  });

  it("is made a plain double bond by the Double Bond tool or 2 first, keeping its side, then cycles as before", () => {
    const plainDocument = withMiddle("double");
    const sided = applyNativeMoleculeBondOrderValueTarget(plainDocument, target(moleculeOf(plainDocument), bondById(plainDocument, "bond_002")), "double");
    expect(sided).toBe(plainDocument);
    const document = clickWithTool(plainDocument, "bond_002");
    const bondTarget = target(moleculeOf(document), bondById(document, "bond_002"));
    expect(doubleBondGestureCycle(document, bondTarget, "double")).toBeUndefined();
    expect(nativeBondOrderTargetRefusal(document, bondTarget, "double")).toBeUndefined();
    const plain = applyNativeMoleculeBondOrderValueTarget(document, bondTarget, "double");
    expect(bondById(plain, "bond_002").display).toEqual(
      Object.fromEntries(Object.entries(bondById(document, "bond_002").display!).filter(([key]) => key !== "bondStyle")));
    expect(renderedDoubleBondSide(moleculeOf(plain), bondById(plain, "bond_002")))
      .toBe(renderedDoubleBondSide(moleculeOf(document), bondById(document, "bond_002")));
    expect(nativeBondOrderEditStatus(document, bondTarget, "double", undefined, "Set hovered bond")).toBe("Set hovered bond to a plain double bond");
    expect(undo({ past: [document], present: plain, future: [] }).present).toBe(document);
    const cycled = doubleBondGestureCycle(plain, target(moleculeOf(plain), bondById(plain, "bond_002")), "double");
    expect(cycled).toBeDefined();
    expect(bondById(cycled!.document, "bond_002").display?.bondStyle).toBeUndefined();
  });

  it.each(["single", "triple"] as const)("drops the style when 1 or 3 or its tool makes the bond %s", order => {
    const document = clickWithTool(withMiddle("double"), "bond_002");
    const after = applyNativeMoleculeBondOrderValueTarget(document, target(moleculeOf(document), bondById(document, "bond_002")), order);
    expect(bondById(after, "bond_002").order).toBe(order);
    expect(bondById(after, "bond_002").display?.bondStyle).toBeUndefined();
    expect(nativeBondEditStatus(document, after, "Set bond to " + order)).toBe("Set bond to " + order);
  });

  it("drops the style when the bond is made E/Z unspecified, by the tool or the inspector", () => {
    const document = clickWithTool(withMiddle("double"), "bond_002");
    const bondTarget = target(moleculeOf(document), bondById(document, "bond_002"));
    for (const after of [applyNativeMoleculeBondOrderValueTarget(document, bondTarget, "double", "either"),
      applyMoleculeBondStereo(document, [bondTarget], "either", perceiveDoubleBondStereoFromMolfile)]) {
      expect(bondById(after, "bond_002")).toMatchObject({ order: "double", stereo: "either" });
      expect(bondById(after, "bond_002").display?.bondStyle).toBeUndefined();
    }
  });

  it.each(["wedge", "hashed", "bold", "wavy", "dashed"] as const)("applies the %s style command as on a plain double bond", bondStyle => {
    const plain = withMiddle("double");
    const dashed = clickWithTool(plain, "bond_002");
    const onPlain = applyNativeBondDisplayStyleTarget(plain, target(moleculeOf(plain), bondById(plain, "bond_002")), bondStyle);
    const onDashed = applyNativeBondDisplayStyleTarget(dashed, target(moleculeOf(dashed), bondById(dashed, "bond_002")), bondStyle);
    expect(onDashed === dashed).toBe(onPlain === plain);
    if (onPlain !== plain) expect(bondById(onDashed, "bond_002")).toEqual(bondById(onPlain, "bond_002"));
  });

  it("names the tool in readable placement status text", () => {
    expect(nativeBondToolStatusLabel(style)).toBe("double bond with one line dashed");
    expect(nativePlacementStatusLabel({ kind: "single-bond", bondStyle: style, bondOrder: "double" } as never))
      .toBe("double bond with one line dashed molecule");
    expect(nativePlacementStatusLabel({ kind: "single-bond", bondOrder: "double" } as never)).toBe("double bond molecule");
  });
});

describe("a double bond with one dashed line keeps its style", () => {
  const styled = () => clickWithTool(withMiddle("double"), "bond_002");
  const keeps = (document: ChemDraftDocument) => moleculeOf(document).bonds.filter(bond => bond.display?.bondStyle === style);

  it("through Clean Up", () => {
    const drawn = styled();
    const molecule = moleculeOf(drawn);
    // Bend the chain out of shape so Clean Up has something to do.
    const document = { ...drawn, pages: [{ ...drawn.pages[0]!, objects: drawn.pages[0]!.objects.map(object => object.id !== molecule.id ? object
      : { ...molecule, atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, x: atom.x + 9, y: atom.y - 13 } : atom) }) }] };
    const cleaned = cleanUpNativeMolecules2d(document, [moleculeOf(document).id]);
    expect(cleaned).not.toBe(document);
    expect(keeps(cleaned).map(bond => [bond.id, bond.order])).toEqual([["bond_002", "double"]]);
  });

  it("through rotate and resize", () => {
    const document = styled();
    expect(keeps(rotateSelectedDocumentObjects90(document))).toHaveLength(1);
    expect(keeps(resizeNativeMoleculeObject(document, moleculeOf(document).id, { x: 1.5, y: 1.5 }))).toHaveLength(1);
  });

  it("through copy and paste, of the molecule and of a fragment, and duplicate", () => {
    const document = styled();
    const molecule = moleculeOf(document);
    for (const fragments of [[], [{ objectId: molecule.id, atomIds: molecule.atoms.map(atom => atom.id), bondIds: [] }]]) {
      const payload = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(createSelectionClipboardPayload(document, fragments)!))!;
      const pasted = pasteSelectionClipboardPayload(document, payload, { x: 500, y: 500 });
      const copies = pasted.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
      expect(copies).toHaveLength(2);
      for (const copy of copies) expect(copy.bonds.filter(bond => bond.display?.bondStyle === style)).toHaveLength(1);
    }
    const duplicated = duplicateSelectedDocumentObjects(document);
    const copies = duplicated.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(copies.map(copy => copy.bonds.filter(bond => bond.display?.bondStyle === style).length)).toEqual([1, 1]);
  });

  it("through Spin 3D flatten", () => {
    const document = styled();
    const molecule = moleculeOf(document);
    const coords3d = molecule.atoms.flatMap((atom, index) => [atom.x / 30, atom.y / 30, index % 2 ? 0.3 : -0.3]);
    const identity: ViewMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const outcome = flattenSpunMolecule(document, molecule.id, coords3d, identity);
    expect(outcome.status).toBe("committed");
    const flattened = outcome.document.pages[0]!.objects.find((object): object is MoleculeObject => object.id === molecule.id)!;
    expect(flattened.bonds.filter(bond => bond.display?.bondStyle === style).map(bond => bond.id)).toEqual(["bond_002"]);
  });

  it("when a benzene ring is fused onto it, as a both-lines-dashed double bond does", () => {
    for (const bondStyle of [style, "dashed"] as const) {
      const base = withMiddle("double");
      const molecule = moleculeOf(base);
      const document = { ...base, pages: [{ ...base.pages[0]!, objects: base.pages[0]!.objects.map(object => object.id !== molecule.id ? object
        : { ...molecule, bonds: molecule.bonds.map(bond => bond.id === "bond_002" ? { ...bond, display: { ...bond.display, bondStyle } } : bond) }) }] };
      const bond = bondById(document, "bond_002");
      const from = moleculeOf(document).atoms.find(atom => atom.id === bond.fromAtomId)!;
      const to = moleculeOf(document).atoms.find(atom => atom.id === bond.toAtomId)!;
      const fused = applyNativeTemplateToolAtTarget(document, target(moleculeOf(document), bond),
        { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 + 10 }, "benzene");
      expect(fused).not.toBe(document);
      const after = fused.pages[0]!.objects.find((object): object is MoleculeObject => object.id === molecule.id)!;
      expect(after.atoms.length).toBe(8);
      expect(after.bonds.find(candidate => candidate.id === "bond_002")).toMatchObject({ order: "double", display: { bondStyle } });
    }
  });
});
