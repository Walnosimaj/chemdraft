import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import {
  isDativeBond, moleculeToMolfileV2000, moleculeToMolfileV3000, type ChemDraftDocument, type MoleculeBond, type MoleculeObject, type ViewMatrix
} from "@chemdraft/chem-core";
import { depictSmiles2D, perceiveDoubleBondStereoFromMolfile } from "@chemdraft/ocl-adapter";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { moleculeSourceHasAtomMaps } from "@chemdraft/document-workflow-core";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { bondDrawingToolCommandId } from "./commands";
import { doubleBondGestureCycle } from "./doubleBondCycle";
import {
  applyClipboardPastePayload, applyFreeformSingleBondToolAtPoint, applyMoleculeBondStereo, insertNativeMolfileMolecule,
  nativeBondOrderEditIsDisplayOnly, nativeBondStereoAvailability, normalizeCommittedDocument, applyNativeBondDisplayStyleTarget,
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
    // Undo and redo through the app's history: MainWindow.dashedDoubleBond.dom.test.tsx.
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
    // A fragment selection leaves the molecule itself unselected; take three of butane's four atoms.
    const unselected = { ...document, selection: { ...document.selection, objectIds: [] } };
    const fragment = { objectId: molecule.id, atomIds: molecule.atoms.slice(0, 3).map(atom => atom.id), bondIds: [] };
    for (const [source, fragments, atomCount] of [[document, [], 4], [unselected, [fragment], 3]] as const) {
      const payload = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(createSelectionClipboardPayload(source, fragments)!))!;
      const pasted = pasteSelectionClipboardPayload(source, payload, { x: 500, y: 500 });
      const copies = pasted.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
      expect(copies).toHaveLength(2);
      expect(copies.map(copy => copy.atoms.length)).toEqual([4, atomCount]);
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

describe("adding or removing the style on a double bond changes only that bond's bondStyle", () => {
  const doubleBondOf = (molecule: MoleculeObject) => molecule.bonds.find(bond => bond.order === "double")!;
  const withStyle = (document: ChemDraftDocument, bondStyle?: typeof style) => {
    const molecule = moleculeOf(document);
    return applyNativeMoleculeBondOrderValueTarget(document, target(molecule, doubleBondOf(molecule)), "double", undefined, bondStyle);
  };
  /** The molecule as it was, with only the double bond's bondStyle set (or removed). */
  const expected = (molecule: MoleculeObject, bondStyle?: typeof style): MoleculeObject => ({ ...molecule,
    bonds: molecule.bonds.map(bond => {
      if (bond !== doubleBondOf(molecule)) return bond;
      const { bondStyle: _old, ...display } = bond.display ?? {};
      const next = { ...display, ...(bondStyle ? { bondStyle } : {}) };
      const { display: _display, ...rest } = bond;
      return Object.keys(next).length ? { ...rest, display: next } : rest;
    }) });
  const reopened = (document: ChemDraftDocument) => moleculeOf(openNativeDocument(createNativeSavePayload(document).contents).document!);

  const v3000WithCollection = () => {
    const drawn = insertNativeMolfileMolecule(createPhase4Document("V3000"), { x: 300, y: 300 }, depictSmiles2D("C[C@H](F)C=C").molfile, "molfile-v2000");
    const text = moleculeToMolfileV3000(moleculeOf(drawn), { fromDocFrame: true, kekuleBondOrders: new Map() }).contents
      .replace("M  V30 END CTAB", "M  V30 BEGIN COLLECTION\nM  V30 MDLV30/STERAC1 ATOMS=(1 2)\nM  V30 END COLLECTION\nM  V30 END CTAB");
    return applyClipboardPastePayload(createPhase4Document("V3000"), { kind: "molfile", text, format: "molfile-v3000", warnings: [] }, { x: 300, y: 300 }).document;
  };
  const atomMapped = () => {
    const lines = depictSmiles2D("C/C=C/C").molfile.split("\n");
    lines[4] = lines[4]!.slice(0, 60) + "  1" + lines[4]!.slice(63);
    return insertNativeMolfileMolecule(createPhase4Document("Mapped"), { x: 300, y: 300 }, lines.join("\n"), "molfile-v2000");
  };
  const named = () => insertNativeMolfileMolecule(createPhase4Document("Named"), { x: 300, y: 300 },
    depictSmiles2D("C=CC").molfile.replace(/^[^\n]*/, "Propene sample"), "molfile-v2000");

  it.each([
    ["a V3000 source with a stereo collection", v3000WithCollection, (molecule: MoleculeObject) => {
      expect(molecule.structureFormat).toBe("molfile-v3000");
      expect(molecule.structure).toContain("MDLV30/STERAC1");
    }],
    ["an atom-mapped source", atomMapped, (molecule: MoleculeObject) => {
      expect(moleculeSourceHasAtomMaps(molecule)).toBe(true);
      const bond = doubleBondOf(molecule);
      // The E/Z lock that atom maps set stays on.
      expect(nativeBondStereoAvailability({ ...createPhase4Document("Lock"), pages: [{ ...createPhase4Document("Lock").pages[0]!, objects: [molecule] }] },
        [{ objectId: molecule.id, bondId: bond.id }]).geometryDisabledReason).toBe("Atom mapping must be removed before changing E/Z");
    }],
    ["a named source", named, (molecule: MoleculeObject) => {
      expect(molecule.structure.split("\n")[0]).toBe("Propene sample");
    }]
  ])("on %s, after adding and after removing it, and after save and reopen", (_name, make, check) => {
    const before = normalizeCommittedDocument(make());
    const original = moleculeOf(before);
    check(original);
    const target0 = target(original, doubleBondOf(original));
    expect(nativeBondOrderEditIsDisplayOnly(before, target0, "double")).toBe(true);
    const added = normalizeCommittedDocument(withStyle(before, style));
    expect(moleculeOf(added)).toEqual(expected(original, style));
    check(moleculeOf(added));
    expect(reopened(added)).toEqual(moleculeOf(added));
    const removed = normalizeCommittedDocument(withStyle(added));
    expect(moleculeOf(removed)).toEqual(original);
    check(moleculeOf(removed));
    expect(reopened(removed)).toEqual(original);
  });

  it("leaves doubleBondSide and doubleBondSideSource as they are, absent included, both ways", () => {
    const xml = '<CDXML><page id="1"><fragment id="2"><n id="3" p="0 30"/><n id="4" p="30 30"/><n id="5" p="45 5"/>' +
      '<b id="6" B="3" E="4" Order="2"/><b id="7" B="4" E="5"/></fragment></page></CDXML>';
    const opened = openChemDraftPayload(xml).document!;
    const fromFile = { ...opened, selection: { ...opened.selection, objectIds: [opened.pages[0]!.objects[0]!.id] } };
    const drawn = withMiddle("double");
    const userSide = (() => {
      const molecule = moleculeOf(drawn);
      return { ...drawn, pages: [{ ...drawn.pages[0]!, objects: [{ ...molecule, bonds: molecule.bonds.map(bond => bond.order !== "double" ? bond
        : { ...bond, display: { doubleBondSide: "right" as const, doubleBondSideSource: "user" as const } }) }] }] };
    })();
    for (const document of [fromFile, drawn, userSide]) {
      const plain = doubleBondOf(moleculeOf(document));
      const added = withStyle(document, style);
      const dashed = doubleBondOf(moleculeOf(added));
      expect(dashed).toEqual({ ...plain, display: { ...plain.display, bondStyle: style } });
      expect(renderedDoubleBondSide(moleculeOf(added), dashed)).toBe(renderedDoubleBondSide(moleculeOf(document), plain));
      const removed = withStyle(added);
      expect(doubleBondOf(moleculeOf(removed))).toEqual(plain);
      expect(moleculeOf(removed)).toEqual(moleculeOf(document));
    }
    expect(doubleBondOf(moleculeOf(fromFile)).display?.doubleBondSide).toBeUndefined();
  });

  it("is not display only when the order changes or a crossed bond is cleared", () => {
    const document = withMiddle("double");
    const molecule = moleculeOf(document);
    expect(nativeBondOrderEditIsDisplayOnly(document, target(molecule, molecule.bonds[0]!), "double")).toBe(false);
    expect(nativeBondOrderEditIsDisplayOnly(document, target(molecule, molecule.bonds[1]!), "single")).toBe(false);
    expect(nativeBondOrderEditIsDisplayOnly(document, target(molecule, molecule.bonds[1]!), "double", "either")).toBe(false);
    const crossed = withMiddle("double", undefined, "either");
    expect(nativeBondOrderEditIsDisplayOnly(crossed, target(moleculeOf(crossed), moleculeOf(crossed).bonds[1]!), "double")).toBe(false);
  });
});

describe("a crossed double bond in a molecule that also holds a dative bond", () => {
  it.each([["the one-line-dashed tool", style], ["the Double Bond tool", undefined]] as const)("refuses %s cleanly", (_name, bondStyle) => {
    const xml = '<CDXML><page id="1"><fragment id="2"><n id="3" p="0 30"/><n id="4" p="30 30"/><n id="5" p="45 5"/>' +
      '<b id="6" B="3" E="4" Order="2" Display="Wavy"/><b id="7" B="4" E="5" Order="1" Display="Dash"/></fragment></page></CDXML>';
    const document = openChemDraftPayload(xml).document!;
    const molecule = document.pages[0]!.objects[0] as MoleculeObject;
    expect(molecule.bonds.some(isDativeBond)).toBe(true);
    const crossed = target(molecule, molecule.bonds.find(bond => bond.stereo === "either")!);
    expect(applyNativeMoleculeBondOrderValueTarget(document, crossed, "double", undefined, bondStyle)).toBe(document);
    expect(nativeBondOrderTargetRefusal(document, crossed, "double", bondStyle))
      .toBe("Bond not changed: E/Z cannot be cleared in a molecule that also holds a dative bond");
  });
});

describe("the selection clipboard payload", () => {
  const header = (document: ChemDraftDocument) => {
    const raw = JSON.parse(serializeSelectionClipboardPayload(createSelectionClipboardPayload(document)!)) as Record<string, unknown>;
    return { minAppVersion: raw.minAppVersion, formatVersion: raw.formatVersion };
  };

  it("carries the version header when it holds the style, so 1.2.5 reads it as a plain double bond", () => {
    expect(header(clickWithTool(withMiddle("double"), "bond_002"))).toEqual({ minAppVersion: "1.2.6", formatVersion: expect.any(String) });
  });

  it("is unchanged, byte for byte, for a selection without it", () => {
    const document = withMiddle("double");
    const payload = createSelectionClipboardPayload(document)!;
    expect(payload.nativeSource).toBeUndefined();
    const { nativeSource: _source, ...rest } = payload;
    expect(serializeSelectionClipboardPayload(payload)).toBe(JSON.stringify(rest));
  });

  it.each([true, false])("survives parse then serialize byte for byte (styled: %s)", styledSelection => {
    const document = withMiddle("double");
    const source = styledSelection ? clickWithTool(document, "bond_002") : document;
    const serialized = serializeSelectionClipboardPayload(createSelectionClipboardPayload(source)!);
    const parsed = parseSelectionClipboardPayload(serialized)!;
    expect(serializeSelectionClipboardPayload(parsed)).toBe(serialized);
  });
});
