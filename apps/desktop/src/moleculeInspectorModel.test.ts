import { describe, expect, it } from "vitest";
import {
  Acs1996StylePreset,
  createEmptyDocument,
  nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type GraphicObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { structureTemplateMolecule } from "@chemdraft/document-workflow-core";
import { structureTemplateById } from "@chemdraft/template-library";
import { planPageSvgRender } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import {
  applyMoleculeAtomLabelStylePatch,
  applyMoleculeBaseStylePatch,
  applyMoleculeTargetBondLength,
  moleculeBondMarginWidthStylePatch
} from "./documentWorkflow";
import {
  customMoleculeAtomLabelBondClearanceCommandPrefix,
  moleculeAtomLabelBondClearanceForCommand,
  moleculeStructureBondMarginWidthCommandId,
  moleculeStructureBondMarginWidthForCommand,
  moleculeStructureNumberRanges
} from "./commands";
import { createMoleculeInspectorModel, representativeMoleculeBondLengthPx, resolveMoleculeInspectorTargets } from "./moleculeInspectorModel";
import {
  moleculeInspectorTemplatePatchFromDrawingStyle,
  parseMoleculeInspectorTemplate,
  serializeMoleculeInspectorTemplate
} from "./moleculeInspectorTemplates";

describe("moleculeInspectorModel", () => {
  it("tolerates measured bond-length noise, rounds the shared display value, and keeps other fields exact", () => {
    const molecules = [22, 21.996, 22.004].map((length, index) => {
      const molecule = singleBondMolecule(`noise_${index}`, 0);
      molecule.atoms[1].x = length;
      molecule.style.bondStrokeWidthPx = 1 + index * 0.001;
      return molecule;
    });
    const selection = { selectedObjectIds: molecules.map((molecule) => molecule.id) };
    const model = createMoleculeInspectorModel(documentWithObjects(molecules), selection);
    expect(model.structure.values.bondLengthPx).toEqual({ value: 22, mixed: false });
    expect(model.structure.values.bondStrokeWidthPx.mixed).toBe(true);

    molecules[0].atoms[1].x = 22.0004;
    expect(createMoleculeInspectorModel(documentWithObjects(molecules), selection).structure.values.bondLengthPx)
      .toEqual({ value: 22, mixed: false });

    molecules[1].atoms[1].x = 22.5;
    expect(createMoleculeInspectorModel(documentWithObjects(molecules.slice(0, 2)), selection).structure.values.bondLengthPx)
      .toEqual({ value: null, mixed: true });
  });

  it("reports the nominal bond length for a perspective molecule", () => {
    const molecule = singleBondMolecule("perspective", 100, {
      style: { projection: "perspective", bondLengthPx: 96 }
    });
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] });
    expect(model.structure.values.bondLengthPx).toEqual({ value: 96, mixed: false });
  });

  it("keeps the measured median bond length for a flat molecule", () => {
    const molecule = benzeneMolecule();
    molecule.style.bondLengthPx = 72;
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] });
    // Four bonds are hypot(52, 30) long; two are 60. The median differs from the mean.
    // The shared value is rounded to the field's three-decimal display precision.
    expect(model.structure.values.bondLengthPx).toEqual({ value: Number(Math.hypot(52, 30).toFixed(3)), mixed: false });
  });

  it.each([undefined, 0, -1, "96"])("keeps the measured length for a perspective molecule with invalid nominal length %s", bondLengthPx => {
    const molecule = singleBondMolecule("perspective", 100, {
      style: { projection: "perspective", bondLengthPx }
    });
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] });
    expect(model.structure.values.bondLengthPx).toEqual({ value: 72, mixed: false });
  });

  it.each([72, 96])("compares each molecule's representative length when detecting mixed values (%i px nominal)", bondLengthPx => {
    const perspective = singleBondMolecule("perspective", 100, {
      style: { projection: "perspective", bondLengthPx }
    });
    const flat = singleBondMolecule("flat", 220, { style: { bondLengthPx: 96 } });
    const model = createMoleculeInspectorModel(documentWithObjects([perspective, flat]), {
      selectedObjectIds: [perspective.id, flat.id]
    });
    expect(model.structure.values.bondLengthPx).toEqual(bondLengthPx === 72
      ? { value: 72, mixed: false } : { value: null, mixed: true });
  });

  it.each([22, 30])("preserves perspective template coordinates when exporting and re-applying %i px Drawn Structure Settings", bondLengthPx => {
    const template = structureTemplateById("calix-4-arene")!;
    const molecule = structureTemplateMolecule(template, {
      document: createEmptyDocument(), centre: { x: 400, y: 300 }, style: { bondLengthPx }
    });
    expect(molecule.style.projection).toBe("perspective");
    const document = documentWithObjects([molecule]);
    const model = createMoleculeInspectorModel(document, { selectedObjectIds: [molecule.id] });
    expect(model.structure.values.bondLengthPx).toEqual({ value: bondLengthPx, mixed: false });

    // Match MainWindow's export and import paths through their exported helpers.
    const contents = serializeMoleculeInspectorTemplate("Perspective Style", {
      ...nativeDrawingStyleFromObjectStyle(molecule.style),
      bondLengthPx: representativeMoleculeBondLengthPx(molecule)
    });
    const imported = parseMoleculeInspectorTemplate(contents);
    const { bondLengthPx: importedLength, ...baseStylePatch } = moleculeInspectorTemplatePatchFromDrawingStyle(imported.drawing);
    const range = moleculeStructureNumberRanges.bondLengthPx;
    const targetLength = Math.min(range.max, Math.max(range.min, importedLength));
    const resized = applyMoleculeTargetBondLength(document, [molecule.id], targetLength);
    const styled = applyMoleculeBaseStylePatch(resized, [molecule.id], baseStylePatch);
    const result = styled.pages[0]!.objects[0] as MoleculeObject;
    expect(result.atoms).toHaveLength(molecule.atoms.length);
    for (const [index, atom] of molecule.atoms.entries()) {
      const after = result.atoms[index]!;
      expect(after.id).toBe(atom.id);
      expect(Math.abs(after.x - atom.x)).toBeLessThan(1e-9);
      expect(Math.abs(after.y - atom.y)).toBeLessThan(1e-9);
    }
  });

  it("keeps position disabled for a whole molecule without a double bond", () => {
    const molecule = singleBondMolecule("single", 100);
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] });
    expect(model.structure.doubleBondTargetCount).toBe(0);
    expect(model.structure.doubleBondDisabledReason).toBe("Select a double bond");
  });

  it("targets only selected bonds when a part selection accompanies its parent object", () => {
    const molecule = benzeneMolecule();
    molecule.bonds[0].order = "double";
    molecule.bonds[2].order = "double";
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), {
      selectedObjectIds: [molecule.id],
      selectedPart: { objectId: molecule.id, kind: "bond", bondId: molecule.bonds[0].id }
    });
    expect(model.structure.doubleBondTargetCount).toBe(1);
    expect(model.structure.doubleBondTargets).toEqual([{ objectId: molecule.id, bondId: molecule.bonds[0].id }]);
    expect(model.structure.targetKind).toBe("bond");
  });

  it("checks implicit-H availability with linear chemistry-field reads on a carbon chain", () => {
    const work = (size: number): number => {
      let reads = 0;
      const count = <T extends object>(value: T): T => new Proxy(value, {
        get(target, key, receiver) {
          if (key === "order" || key === "hydrogenCount") reads += 1;
          return Reflect.get(target, key, receiver);
        }
      });
      const molecule = singleBondMolecule("chain", 100, {
        atoms: Array.from({ length: size }, (_, i) => count({
          id: `a${i}`, element: "C", x: 20 * i, y: 20 * (i % 2), formalCharge: 0
        })),
        bonds: Array.from({ length: size - 1 }, (_, i) => count({
          id: `b${i}`, fromAtomId: `a${i}`, toAtomId: `a${i + 1}`, order: "single" as const
        }))
      });
      const model = createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] });
      expect(model.atomLabels.implicitHydrogensAffectLabels).toBe(false);
      return reads;
    };
    const small = work(80);
    expect(small).toBeGreaterThan(0);
    expect(work(160)).toBeLessThan(small * 2.2);
  });
  it("resolves selected molecules and parent part molecules in stable document order", () => {
    const first = singleBondMolecule("mol_a", 100);
    const second = singleBondMolecule("mol_b", 220);
    const art: GraphicObject = {
      id: "graphic_ignored",
      type: "graphic",
      graphicKind: "rect",
      x: 20,
      y: 20,
      width: 32,
      height: 24,
      rotation: 0,
      style: {},
      data: {}
    };
    const document = documentWithObjects([first, art, second]);

    const targets = resolveMoleculeInspectorTargets(document, {
      selectedObjectIds: [second.id, art.id, first.id],
      selectedPart: { objectId: second.id, kind: "atom", atomId: "mol_b_atom_1" }
    });

    expect(targets).toEqual({
      moleculeObjectIds: [first.id, second.id],
      ringTargets: [],
      atomTargets: [{ objectId: second.id, atomId: "mol_b_atom_1" }],
      bondTargets: [],
      atomLabelTargets: [{ objectId: second.id, atomId: "mol_b_atom_1" }],
      context: "atom"
    });
  });

  it("scopes Atom Labels values to selected atom targets before molecule defaults", () => {
    const molecule = singleBondMolecule("mol_labels", 100, {
      atoms: [
        { id: "atom_oh", element: "O", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_nh", element: "N", x: 172, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_oh", toAtomId: "atom_nh", order: "single" }
      ],
      style: {
        atomLabelFontSizePx: 12,
        atomLabelColor: "#111111",
        atomLabelFontSizes: { atom_oh: 18, atom_nh: 9 },
        atomLabelColors: { atom_oh: "#1f5fbf", atom_nh: "#b3261e" },
        atomLabelPlacements: { atom_oh: "above", atom_nh: "below" }
      }
    });
    const document = documentWithObjects([molecule]);

    const model = createMoleculeInspectorModel(document, {
      selectedObjectIds: [],
      selectedPart: { objectId: molecule.id, kind: "atom", atomId: "atom_oh" }
    });

    expect(model.targets.atomLabelTargets).toEqual([{ objectId: molecule.id, atomId: "atom_oh" }]);
    expect(model.atomLabels.targetKind).toBe("atom");
    expect(model.atomLabels.targetCount).toBe(1);
    expect(model.atomLabels.values.fontSizePx).toEqual({ value: 18, mixed: false });
    expect(model.atomLabels.values.color).toEqual({ value: "#1f5fbf", mixed: false });
    expect(model.atomLabels.values.placement).toEqual({ value: "above", mixed: false });
    expect(model.suggestedTab).toBe("atom-labels");
  });

  it("reports no label background unless one was set, as the drawing draws none", () => {
    const labelled = (style: MoleculeObject["style"]) => singleBondMolecule("mol_bg", 100, {
      atoms: [
        { id: "atom_o", element: "O", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_n", element: "N", x: 172, y: 100, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_o", toAtomId: "atom_n", order: "single" }],
      style
    });
    const atomModel = (molecule: MoleculeObject, atomId: string) => createMoleculeInspectorModel(documentWithObjects([molecule]), {
      selectedObjectIds: [],
      selectedPart: { objectId: molecule.id, kind: "atom", atomId }
    }).atomLabels.values.backgroundColor;
    const moleculeModel = (molecule: MoleculeObject) =>
      createMoleculeInspectorModel(documentWithObjects([molecule]), { selectedObjectIds: [molecule.id] }).atomLabels.values.backgroundColor;

    // Nothing stored, or the paper white every preset stores: no outline is drawn, so none is reported.
    for (const style of [{}, { atomLabelBackgroundColor: "#ffffff" }, { atomLabelBackgroundColor: "white" }]) {
      const molecule = labelled(style);
      // The style still reads paper white: only what is drawn changed.
      expect(["#ffffff", "white"]).toContain(nativeDrawingStyleFromObjectStyle(molecule.style).atomLabelBackgroundColor);
      expect(atomModel(molecule, "atom_o")).toEqual({ value: "transparent", mixed: false });
      expect(moleculeModel(molecule)).toEqual({ value: "transparent", mixed: false });
    }
    // A background set on the atom is kept, paper white included; its neighbour still has none.
    const perAtom = labelled({ atomLabelBackgroundColors: { atom_o: "#ffffff", atom_n: "transparent" } });
    expect(atomModel(perAtom, "atom_o")).toEqual({ value: "#ffffff", mixed: false });
    expect(atomModel(perAtom, "atom_n")).toEqual({ value: "transparent", mixed: false });
    expect(createMoleculeInspectorModel(documentWithObjects([labelled({ atomLabelBackgroundColors: { atom_o: "#ffeeaa" } })]), {
      selectedObjectIds: [],
      selectedPart: { objectId: "mol_bg", kind: "atom", atomId: "atom_n" }
    }).atomLabels.values.backgroundColor).toEqual({ value: "transparent", mixed: false });
    // A molecule-wide colour other than paper white is drawn, on every label and the molecule alike.
    const tinted = labelled({ atomLabelBackgroundColor: "#ffeeaa" });
    expect(atomModel(tinted, "atom_n")).toEqual({ value: "#ffeeaa", mixed: false });
    expect(moleculeModel(tinted)).toEqual({ value: "#ffeeaa", mixed: false });
  });

  it("keeps selected rings separate from molecule targets and keeps Molecule Inspector on Structure", () => {
    const molecule = benzeneMolecule();
    const document = documentWithObjects([molecule]);

    const model = createMoleculeInspectorModel(document, {
      selectedObjectIds: [molecule.id],
      selectedPart: {
        objectId: molecule.id,
        kind: "ring",
        ringKey: "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006"
      }
    });

    expect(model.targets.moleculeObjectIds).toEqual([molecule.id]);
    expect(model.targets.ringTargets).toHaveLength(1);
    expect(model.targets.context).toBe("ring");
    expect(model.suggestedTab).toBe("structure");
    expect(model.rings.selectedCount).toBe(1);
    expect(model.structure.targetCount).toBe(1);
    expect(model.structure.targetKind).toBe("molecule");
    expect(model.atomLabels.targetCount).toBe(1);
  });

  it("scopes Structure values to selected bond targets before molecule defaults", () => {
    const molecule = singleBondMolecule("mol_bonds", 100, {
      bonds: [
        { id: "bond_a", fromAtomId: "mol_bonds_atom_1", toAtomId: "mol_bonds_atom_2", order: "single" },
        { id: "bond_b", fromAtomId: "mol_bonds_atom_2", toAtomId: "mol_bonds_atom_3", order: "single" }
      ],
      atoms: [
        { id: "mol_bonds_atom_1", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "mol_bonds_atom_2", element: "C", x: 172, y: 100, formalCharge: 0 },
        { id: "mol_bonds_atom_3", element: "C", x: 244, y: 100, formalCharge: 0 }
      ],
      style: {
        bondStrokeWidthPx: 2,
        bondColor: "#111111",
        bondStrokeWidths: { bond_a: 5 },
        bondColors: { bond_a: "#1f5fbf" },
        bondLineCaps: { bond_a: "round" }
      }
    });
    const document = documentWithObjects([molecule]);

    const model = createMoleculeInspectorModel(document, {
      selectedObjectIds: [],
      selectedPart: { objectId: molecule.id, kind: "bond", bondId: "bond_a" }
    });

    expect(model.targets.bondTargets).toEqual([{ objectId: molecule.id, bondId: "bond_a" }]);
    expect(model.structure.targetKind).toBe("bond");
    expect(model.structure.targetCount).toBe(1);
    expect(model.structure.values.bondStrokeWidthPx).toEqual({ value: 5, mixed: false });
    expect(model.structure.values.bondColor).toEqual({ value: "#1f5fbf", mixed: false });
    expect(model.structure.values.bondLineCap).toEqual({ value: "round", mixed: false });
    expect(model.suggestedTab).toBe("structure");
  });

  it("resolves ring targets from every selected native molecule part", () => {
    const first = benzeneMolecule();
    const second = benzeneMolecule();
    second.id = "mol_ring_b";
    second.atoms = second.atoms.map((atom) => ({ ...atom, id: `${atom.id}_b` }));
    second.bonds = second.bonds.map((bond) => ({
      ...bond,
      id: `${bond.id}_b`,
      fromAtomId: `${bond.fromAtomId}_b`,
      toAtomId: `${bond.toAtomId}_b`
    }));
    const document = documentWithObjects([first, second]);

    const model = createMoleculeInspectorModel(document, {
      selectedObjectIds: [],
      selectedPart: {
        objectId: second.id,
        kind: "ring",
        ringKey: "bond_001_b|bond_002_b|bond_003_b|bond_004_b|bond_005_b|bond_006_b"
      },
      selectedParts: [
        {
          objectId: first.id,
          kind: "ring",
          ringKey: "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006"
        },
        {
          objectId: second.id,
          kind: "ring",
          ringKey: "bond_001_b|bond_002_b|bond_003_b|bond_004_b|bond_005_b|bond_006_b"
        }
      ]
    });

    expect(model.targets.moleculeObjectIds).toEqual([first.id, second.id]);
    expect(model.targets.ringTargets.map((target) => `${target.objectId}:${target.ringKey}`)).toEqual([
      "mol_ring:bond_001|bond_002|bond_003|bond_004|bond_005|bond_006",
      "mol_ring_b:bond_001_b|bond_002_b|bond_003_b|bond_004_b|bond_005_b|bond_006_b"
    ]);
    expect(model.rings.selectedCount).toBe(2);
  });

  it("reports mixed Structure and Atom Label values across molecule targets", () => {
    const first = singleBondMolecule("mol_a", 100, {
      style: {
        chainAngleDegrees: 120,
        bondColor: "#111111",
        bondSpacingMode: "percent",
        bondSpacingPercent: 18,
        bondBoldWidthPx: 4.8,
        atomIndicatorShowQuery: true,
        atomLabelFontFamily: "Arial"
      }
    });
    const second = singleBondMolecule("mol_b", 220, {
      style: {
        chainAngleDegrees: 109.5,
        bondColor: "#222222",
        bondSpacingMode: "percent",
        bondSpacingPercent: 18,
        bondBoldWidthPx: 5.2,
        atomIndicatorShowQuery: false,
        atomLabelFontFamily: "Arial"
      }
    });
    const document = documentWithObjects([first, second]);

    const model = createMoleculeInspectorModel(document, {
      selectedObjectIds: [first.id, second.id]
    });

    expect(model.structure.values.bondColor).toEqual({ value: null, mixed: true });
    expect(model.structure.values.chainAngleDegrees).toEqual({ value: null, mixed: true });
    expect(model.structure.values.bondSpacingMode).toEqual({ value: "percent", mixed: false });
    expect(model.structure.values.bondSpacingPercent).toEqual({ value: 18, mixed: false });
    expect(model.structure.values.bondBoldWidthPx).toEqual({ value: null, mixed: true });
    expect(model.structure.values.atomIndicatorShowQuery).toEqual({ value: null, mixed: true });
    expect(model.atomLabels.values.fontFamily).toEqual({ value: "Arial", mixed: false });
    expect(model.suggestedTab).toBe("structure");
  });
});

function documentWithObjects(objects: Array<MoleculeObject | GraphicObject>): ChemDraftDocument {
  const document = createEmptyDocument({
    id: "doc_molecule_inspector",
    pageId: "page_molecule_inspector",
    title: "Drawn Structure Settings"
  });
  return {
    ...document,
    pages: [{ ...document.pages[0], objects }]
  };
}

describe("implicit hydrogen applicability", () => {
  // The widget disables its implicit-hydrogen toggle off this flag, because the field only shows
  // up on atoms that already render a label — clicking it on a skeletal chain changes nothing.
  it("is false for a skeletal carbon chain, which renders no atom labels at all", () => {
    const molecule = singleBondMolecule("mol_skeletal", 100);
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), {
      selectedObjectIds: [molecule.id]
    });

    expect(model.atomLabels.enabled).toBe(true);
    expect(model.atomLabels.implicitHydrogensAffectLabels).toBe(false);
  });

  it("is true once terminal carbons render labels the hydrogens can attach to", () => {
    const molecule = singleBondMolecule("mol_terminal", 100, {
      style: { atomLabelShowTerminalCarbons: true }
    });
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), {
      selectedObjectIds: [molecule.id]
    });

    expect(model.atomLabels.implicitHydrogensAffectLabels).toBe(true);
  });

  it("is true for a heteroatom, which is labelled without any carbon setting", () => {
    const molecule = singleBondMolecule("mol_hetero", 100, {
      atoms: [
        { id: "atom_c", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_o", element: "O", x: 172, y: 100, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_1", fromAtomId: "atom_c", toAtomId: "atom_o", order: "single" }]
    });
    const model = createMoleculeInspectorModel(documentWithObjects([molecule]), {
      selectedObjectIds: [molecule.id]
    });

    expect(model.atomLabels.implicitHydrogensAffectLabels).toBe(true);
  });

  it("scopes to the selected atom, so picking a bare carbon reports no effect", () => {
    const molecule = singleBondMolecule("mol_scoped", 100, {
      atoms: [
        { id: "atom_c", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_o", element: "O", x: 172, y: 100, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_1", fromAtomId: "atom_c", toAtomId: "atom_o", order: "single" }]
    });
    const document = documentWithObjects([molecule]);

    const carbonOnly = createMoleculeInspectorModel(document, {
      selectedObjectIds: [],
      selectedPart: { objectId: molecule.id, kind: "atom", atomId: "atom_c" }
    });
    const oxygenOnly = createMoleculeInspectorModel(document, {
      selectedObjectIds: [],
      selectedPart: { objectId: molecule.id, kind: "atom", atomId: "atom_o" }
    });

    expect(carbonOnly.atomLabels.implicitHydrogensAffectLabels).toBe(false);
    expect(oxygenOnly.atomLabels.implicitHydrogensAffectLabels).toBe(true);
  });
});

function singleBondMolecule(
  id: string,
  x: number,
  overrides: Partial<MoleculeObject> = {}
): MoleculeObject {
  return {
    id,
    type: "molecule",
    x,
    y: 100,
    width: 72,
    height: 32,
    rotation: 0,
    structureFormat: "smiles",
    structure: "CC",
    atoms: [
      { id: `${id}_atom_1`, element: "C", x, y: 100, formalCharge: 0 },
      { id: `${id}_atom_2`, element: "C", x: x + 72, y: 100, formalCharge: 0 }
    ],
    bonds: [
      { id: `${id}_bond_1`, fromAtomId: `${id}_atom_1`, toAtomId: `${id}_atom_2`, order: "single" }
    ],
    superatoms: [],
    rGroups: [],
    ...overrides,
    style: {
      ...overrides.style
    }
  };
}

function benzeneMolecule(): MoleculeObject {
  return {
    id: "mol_ring",
    type: "molecule",
    x: 150,
    y: 120,
    width: 120,
    height: 104,
    rotation: 0,
    style: {},
    structureFormat: "smiles",
    structure: "c1ccccc1",
    atoms: [
      { id: "atom_001", element: "C", x: 210, y: 120, formalCharge: 0 },
      { id: "atom_002", element: "C", x: 262, y: 150, formalCharge: 0 },
      { id: "atom_003", element: "C", x: 262, y: 210, formalCharge: 0 },
      { id: "atom_004", element: "C", x: 210, y: 240, formalCharge: 0 },
      { id: "atom_005", element: "C", x: 158, y: 210, formalCharge: 0 },
      { id: "atom_006", element: "C", x: 158, y: 150, formalCharge: 0 }
    ],
    bonds: [
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
      { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
      { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" },
      { id: "bond_004", fromAtomId: "atom_004", toAtomId: "atom_005", order: "single" },
      { id: "bond_005", fromAtomId: "atom_005", toAtomId: "atom_006", order: "single" },
      { id: "bond_006", fromAtomId: "atom_006", toAtomId: "atom_001", order: "single" }
    ],
    superatoms: [],
    rGroups: []
  };
}

describe("atom label bond clearance from the Inspector", () => {
  // The Inspector's clearance command writes the molecule's `atomLabelBondClearancePx` (no atom labels
  // targeted) or the atoms' own map entries; either must move the bond end away from the label's ink.
  const acsMolecule = (): MoleculeObject => ({
    ...singleBondMolecule("mol_clearance", 100),
    style: stylePresetToObjectStyle(Acs1996StylePreset),
    atoms: [
      { id: "mol_clearance_c", element: "C", x: 100, y: 100, formalCharge: 0 },
      { id: "mol_clearance_n", element: "N", x: 100 + Acs1996StylePreset.drawing.bondLengthPx, y: 100, formalCharge: 0, hydrogenCount: 0 }
    ],
    bonds: [{ id: "mol_clearance_bond", fromAtomId: "mol_clearance_c", toAtomId: "mol_clearance_n", order: "single" }]
  });
  const bondEndX = (document: ChemDraftDocument): number => {
    const line = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments).find((fragment) =>
      fragment.tag === "line" && fragment.attrs["data-bond-id"] === "mol_clearance_bond");
    return Math.max(Number(line!.attrs.x1), Number(line!.attrs.x2));
  };
  const command = (value: number) => moleculeAtomLabelBondClearanceForCommand(`${customMoleculeAtomLabelBondClearanceCommandPrefix}${value}`)!;

  // ACS margin is 1.6 pt (2.133 units) and the 0.2 em cap 2.667 units. The preset stores its margin as the
  // clearance, so a clearance of 1 (under the margin) changes nothing and a raised one shows from the margin up.
  const margin = Acs1996StylePreset.drawing.bondMarginWidthPx;
  const capPx = 0.2 * Acs1996StylePreset.drawing.atomLabelFontSizePx;
  const lowered = (document: ChemDraftDocument, moleculeId: string) =>
    applyMoleculeBaseStylePatch(document, [moleculeId], { atomLabelBondClearancePx: command(1).value });

  it("moves the bond end away from the label when the molecule-wide clearance is raised", () => {
    const molecule = acsMolecule();
    const document = documentWithObjects([molecule]);
    const stored = bondEndX(document);
    const low = lowered(document, molecule.id);
    const before = bondEndX(low);
    // The preset's stored clearance is its margin, so lowering it under the margin moves nothing.
    expect(Acs1996StylePreset.drawing.atomLabelBondClearancePx).toBe(margin);
    expect(before - stored).toBeCloseTo(0, 6);
    const { value } = command(2.5);
    const changed = applyMoleculeBaseStylePatch(low, [molecule.id], { atomLabelBondClearancePx: value });
    expect(createMoleculeInspectorModel(changed, { selectedObjectIds: [molecule.id] }).atomLabels.values.bondClearancePx)
      .toEqual({ value: 2.5, mixed: false });
    // 2.5 is between the margin and the cap, so the end moves by the difference.
    expect(before - bondEndX(changed)).toBeCloseTo(2.5 - margin, 6);
    // Back to the preset's value, the drawing is the preset's one again.
    const restored = applyMoleculeBaseStylePatch(changed, [molecule.id], { atomLabelBondClearancePx: margin });
    expect(bondEndX(restored)).toBeCloseTo(stored, 9);
    // The base style's 7 (what older ACS drawings store) is above the cap, so the bond keeps 0.2 em.
    const base = applyMoleculeBaseStylePatch(changed, [molecule.id], { atomLabelBondClearancePx: 7 });
    expect(stored - bondEndX(base)).toBeCloseTo(capPx - margin, 6);
  });

  it("Margin width sets the margin and the clearance together, so it moves the bond end of a molecule storing clearance 7", () => {
    // An older or imported molecule on the base style: margin 6, clearance 7, 15 px labels, so its bonds end 0.2 em
    // (3 px) from the label. The margin alone cannot bring them nearer: the clearance holds the gap at the cap.
    const molecule = { ...acsMolecule(), style: { atomLabelBondClearancePx: 7 } };
    const document = documentWithObjects([molecule]);
    const stored = bondEndX(document);
    const { value } = moleculeStructureBondMarginWidthForCommand(moleculeStructureBondMarginWidthCommandId(1))!;
    expect(bondEndX(applyMoleculeBaseStylePatch(document, [molecule.id], { bondMarginWidthPx: value }))).toBeCloseTo(stored, 9);
    const changed = applyMoleculeBaseStylePatch(document, [molecule.id], moleculeBondMarginWidthStylePatch(value));
    const style = changed.pages[0]!.objects[0]!.style;
    expect(style).toMatchObject({ bondMarginWidthPx: 1, atomLabelBondClearancePx: 1 });
    // One update of the molecule, both fields in it.
    expect(changed.pages[0]!.objects).toHaveLength(1);
    const model = createMoleculeInspectorModel(changed, { selectedObjectIds: [molecule.id] });
    expect(model.structure.values.bondMarginWidthPx).toEqual({ value: 1, mixed: false });
    expect(model.atomLabels.values.bondClearancePx).toEqual({ value: 1, mixed: false });
    // The end moves from 0.2 em of the 15 px label to the 1 px margin.
    expect(bondEndX(changed) - stored).toBeCloseTo(0.2 * 15 - 1, 6);
  });

  it("moves the bond end when the clearance is set on the atom's own label", () => {
    const molecule = acsMolecule();
    const document = lowered(documentWithObjects([molecule]), molecule.id);
    const before = bondEndX(document);
    const changed = applyMoleculeAtomLabelStylePatch(document, [{ objectId: molecule.id, atomId: "mol_clearance_n" }],
      { atomLabelBondClearancePx: command(2.5).value });
    expect(before - bondEndX(changed)).toBeCloseTo(2.5 - margin, 6);
  });
});
