import { beforeAll, describe, expect, it } from "vitest";

import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { applyPatch, applyPatches, resolveRepeatUnitAtomMembership, type ChemDraftDocument, type MoleculeObject, type ViewMatrix } from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { planPageSvgRender, transformPointForObject } from "@chemdraft/layout-engine";
import { depictSmiles2D, ensureOclResources, oclConformerGenerator, type Depiction2D } from "@chemdraft/ocl-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";

import { convertNativeTextObjectToAtomLabel, copyAsMolfile, createPhase4Document, flattenNativeMolecule3d, flattenSpunMolecule, insertNativeTextObject, normalizeCommittedDocument } from "./documentWorkflow";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { bondDepthWeights, projectSpin, spinJoinedBondFragments, type ScreenPlacement } from "./interaction/spinOverlay";
import { projectedDoubleBondSides } from "./interaction/projectedDoubleBondSides";

const IDENTITY: ViewMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function molecule(id: string, atoms: MoleculeObject["atoms"], bonds: MoleculeObject["bonds"]): MoleculeObject {
  return {
    id,
    type: "molecule",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    style: {},
    structureFormat: "molfile-v2000",
    structure: "",
    atoms,
    bonds,
    superatoms: [],
    rGroups: []
  };
}

function documentWith(mol: MoleculeObject): ChemDraftDocument {
  const base = createPhase4Document("Spin Flatten Fixture");
  return applyPatches(base, [
    { op: "addObject", pageId: base.pages[0].id, object: mol },
    { op: "setSelection", pageId: base.pages[0].id, objectIds: [mol.id] }
  ]);
}

function moleculeOf(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = document.pages[0].objects.find((object) => object.id === id);
  if (!found || found.type !== "molecule") throw new Error("molecule missing");
  return found;
}

/** Build a document-frame molecule + its OCL 3D conformer coords from a SMILES. */
async function conformerFromSmiles(smiles: string, id: string) {
  const dep: Depiction2D = depictSmiles2D(smiles);
  const mol = molecule(
    id,
    dep.atoms.map((atom, index) => ({ id: `a${index}`, element: atom.element, x: 50 + atom.x * 20, y: 50 + atom.y * 20, formalCharge: atom.charge })),
    dep.bonds.map((bond, index) => ({
      id: `b${index}`,
      fromAtomId: `a${bond.from}`,
      toAtomId: `a${bond.to}`,
      order: bond.order === "aromatic" || bond.order === "unknown" ? "single" : bond.order,
      ...(bond.wedge ? { display: { bondStyle: bond.wedge } } : {})
    }))
  );
  const conformer = await oclConformerGenerator.generate3DConformer({ molfile: dep.molfile }, { optimize: "auto" });
  return { mol, coords3d: conformer.mapping.coords3dByOriginalAtom, embedStatus: conformer.embed.status };
}

beforeAll(async () => {
  installNodeRdkitModuleLoader();
  await ensureOclResources();
});

describe("flattenSpunMolecule — commit mechanics", () => {
  it("keeps a 334-heavy-atom explicit-H graph above V2000's atom/bond limit using V3000", () => {
    const atoms: MoleculeObject["atoms"] = [];
    const bonds: MoleculeObject["bonds"] = [];
    const addBond = (a: string, b: string) => bonds.push({ id: `b${bonds.length}`, fromAtomId: a, toAtomId: b, order: "single" });
    for (let i = 0; i < 334; i++) {
      const carbon = `c${i}`;
      atoms.push({ id: carbon, element: "C", formalCharge: 0, x: i * 2, y: i % 2 });
      if (i > 0) addBond(`c${i - 1}`, carbon);
      for (let h = 0; h < (i === 0 || i === 333 ? 3 : 2); h++) {
        const hydrogen = `h${i}_${h}`;
        atoms.push({ id: hydrogen, element: "H", formalCharge: 0, x: i * 2 + (h === 2 ? -0.5 : 0.5), y: i % 2 + (h % 2 ? 1 : -1) });
        addBond(carbon, hydrogen);
      }
    }
    const coords = atoms.flatMap(atom => [atom.x, -atom.y, 0]);
    const outcome = flattenNativeMolecule3d(molecule("large", atoms, bonds), coords, IDENTITY,
      { placement: { centerX: 400, centerY: 200, scale: 1 } });
    expect(outcome.status).toBe("committed");
    expect(outcome.molecule?.atoms).toHaveLength(1004);
    expect(outcome.molecule?.bonds).toHaveLength(1003);
    expect(outcome.molecule?.structureFormat).toBe("molfile-v3000");
    expect(outcome.molecule?.structure).toContain("M  V30 COUNTS 1004 1003");
  }, 15000);
  it("commits an achiral flatten: geometry + molfile rewritten, graph preserved", () => {
    // Butane-ish chain with hand-authored 3D coords (no stereo → no wedges).
    const mol = molecule(
      "mol_chain",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 100, formalCharge: 0 },
        { id: "a2", element: "C", x: 160, y: 100, formalCharge: 0 },
        { id: "a3", element: "C", x: 190, y: 100, formalCharge: 0 }
      ],
      [
        { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" },
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "double" },
        { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" }
      ]
    );
    const document = documentWith(mol);
    // A non-planar zig-zag conformer so the projection is non-degenerate.
    const coords3d = [0, 0, 0, 1, 0.4, 0.3, 2, 0, -0.3, 3, 0.4, 0.3];
    const outcome = flattenSpunMolecule(document, "mol_chain", coords3d, IDENTITY);

    expect(outcome.status).toBe("committed");
    const next = moleculeOf(outcome.document, "mol_chain");
    expect(next.atoms).toHaveLength(4);
    expect(next.bonds.map((b) => b.order)).toEqual(["single", "double", "single"]);
    expect(next.structureFormat).toBe("molfile-v2000");
    expect(next.structure).toContain("V2000");
    // Coordinates actually changed (a flatten happened).
    expect(next.atoms.map((a) => `${a.x.toFixed(2)},${a.y.toFixed(2)}`)).not.toEqual(
      mol.atoms.map((a) => `${a.x.toFixed(2)},${a.y.toFixed(2)}`)
    );
  });

  it("keeps a typed NH3+ label and its chemistry, and stores it as the ammonium it names", async () => {
    const typed = insertNativeTextObject(createPhase4Document("Typed NH3+ spin"), { x: 300, y: 300 }, "NH3+");
    const converted = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    const objectId = converted.target!.objectId;
    const before = moleculeOf(converted.document, objectId);
    expect(before.atoms).toEqual([expect.objectContaining({ element: "NH3", formalCharge: 1, labelLiteral: true })]);
    const canonical = async (mol: MoleculeObject) =>
      (await computeStructureIdentifiers(nativeSingleBondGraphSmiles(mol.atoms, mol.bonds)))?.smiles;
    const beforeSmiles = await canonical(before);
    expect(beforeSmiles).toBe((await computeStructureIdentifiers("[NH3+]"))?.smiles);

    const placement: ScreenPlacement = { centerX: 280, centerY: 220, scale: 32 };
    const outcome = flattenSpunMolecule(converted.document, objectId, [0.2, -0.1, 0.3], IDENTITY, { placement });
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    const after = moleculeOf(outcome.document, objectId);
    expect(after.atoms).toEqual([expect.objectContaining({ element: "NH3", formalCharge: 1, labelLiteral: true })]);
    expect(after.atoms[0]!.x).toBeCloseTo(placement.centerX, 6);
    expect(after.atoms[0]!.y).toBeCloseTo(placement.centerY, 6);
    expect(await canonical(after)).toBe(beforeSmiles);
    // The stored molfile spells "NH3" as N with three hydrogens, so it names the same [NH3+] the atoms
    // do and nothing is lost. (Before the storage spelling it was a dummy "*" with a lossy warning.)
    expect((await computeStructureIdentifiers(after.structure))?.smiles).toBe(beforeSmiles);
    expect(outcome.warnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([]);
  });

  it("refuses without touching the document when the conformer length is wrong", () => {
    const mol = molecule(
      "mol_bad",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 100, formalCharge: 0 }
      ],
      [{ id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" }]
    );
    const document = documentWith(mol);
    const outcome = flattenSpunMolecule(document, "mol_bad", [0, 0, 0], IDENTITY); // wrong length
    expect(outcome.status).toBe("refused");
    expect(outcome.document).toBe(document); // identical reference — untouched
  });

  it("refuses to flatten when reversing an imported SRU crossing makes its membership unresolved", () => {
    const document = openChemDraftPayload(`<CDXML>
      <page id="1" BoundingBox="0 0 612 792">
        <fragment id="10">
          <n id="11" Element="9" p="330 300"/>
          <n id="12" Element="6" p="300 300"/>
          <n id="13" Element="17" p="285 274"/>
          <n id="14" Element="35" p="285 326"/>
          <b id="15" B="11" E="12" Order="1"/>
          <b id="16" B="12" E="13" Order="1" Display="WedgeBegin"/>
          <b id="17" B="12" E="14" Order="1"/>
        </fragment>
        <graphic id="20" GraphicType="Bracket" BracketType="Square" BoundingBox="273 310 280 260"/>
        <graphic id="21" GraphicType="Bracket" BracketType="Square" BoundingBox="310 260 317 310"/>
        <bracketedgroup id="30" BracketedObjectIDs="12 13" BracketUsage="SRU" SRULabel="n">
          <bracketattachment id="31" GraphicID="20"><crossingbond id="32" BondID="17" InnerAtomID="12"/></bracketattachment>
          <bracketattachment id="33" GraphicID="21"><crossingbond id="34" BondID="15" InnerAtomID="12"/></bracketattachment>
        </bracketedgroup>
      </page>
    </CDXML>`).document!;
    const page = document.pages[0];
    const original = page.objects.find(object => object.type === "molecule")!;
    const membershipIn = (doc: ChemDraftDocument) => {
      const { objects } = doc.pages[0];
      const pair = objects.filter(object => object.type === "bracket");
      return resolveRepeatUnitAtomMembership(pair, objects, { atomPosition: transformPointForObject });
    };
    const before = membershipIn(document);
    expect(before).toMatchObject({ imported: true, unresolved: false });
    const salRecord = "M  SAL   1  2   2   3";
    expect(copyAsMolfile(document, "v2000", [])).toContain(salRecord);

    // F projects out of plane, moving the wedge onto the F–C crossing and reversing it.
    const coords3d = [1, 0, 1, 0, 0, 0, -0.5, 0.87, 0, -0.5, -0.87, 0];
    const projected = flattenNativeMolecule3d(original, coords3d, IDENTITY, { bounds: page });
    expect(projected.status, projected.refusalReasons.join(" ")).toBe("committed");
    const { atoms, bonds, structure, structureFormat } = projected.molecule!;
    const candidate = normalizeCommittedDocument(applyPatch(document, {
      op: "updateObject", objectId: original.id, changes: { atoms, bonds, structure, structureFormat }
    }));
    const after = membershipIn(candidate);
    expect(after.members.map(member => member.atomIds)).toEqual(before.members.map(member => member.atomIds));
    expect(after).toMatchObject({ unresolved: true, reason: expect.stringContaining("no longer has its original endpoints") });
    expect(copyAsMolfile(candidate, "v2000", [])).not.toContain("M  SAL");

    const outcome = flattenSpunMolecule(document, original.id, coords3d, IDENTITY);
    expect(outcome.status).toBe("refused");
    expect(outcome.refusalReasons).toEqual(["the polymer bracket's crossing bonds could no longer be matched from this view. Rotate slightly and try again."]);
    expect(outcome.document).toBe(document);
    expect(copyAsMolfile(outcome.document, "v2000", [])).toContain(salRecord);
  });
});

describe("flattenSpunMolecule — perspective depth weights", () => {
  it("bakes normalized near/far bond weights from the final view depth", () => {
    const mol = molecule(
      "mol_depth",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 110, formalCharge: 0 },
        { id: "a2", element: "C", x: 160, y: 100, formalCharge: 0 },
        { id: "a3", element: "C", x: 190, y: 110, formalCharge: 0 }
      ],
      [
        { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" },
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" },
        { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" }
      ]
    );
    const document = documentWith(mol);
    // Identity view ⇒ depth = z. Bond mean depths: 0.5 / 1.5 / 2.5 → weights 0 / 0.5 / 1.
    const coords3d = [0, 0, 0, 1, 0.4, 1, 2, 0, 2, 3, 0.4, 3];
    const outcome = flattenSpunMolecule(document, "mol_depth", coords3d, IDENTITY);

    expect(outcome.status).toBe("committed");
    const next = moleculeOf(outcome.document, "mol_depth");
    expect(next.bonds.map((bond) => bond.display?.depthWeight)).toEqual([0, 0.5, 1]);
  });

  it("writes no weights for a planar view and clears stale ones from an earlier flatten", () => {
    const mol = molecule(
      "mol_flat",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 110, formalCharge: 0 },
        { id: "a2", element: "C", x: 160, y: 100, formalCharge: 0 }
      ],
      [
        { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single", display: { depthWeight: 0.8 } },
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single", display: { depthWeight: 0.2 } }
      ]
    );
    const document = documentWith(mol);
    // All z = 0: no depth spread — stale weights must come off, not linger.
    const coords3d = [0, 0, 0, 1, 0.4, 0, 2, 0, 0];
    const outcome = flattenSpunMolecule(document, "mol_flat", coords3d, IDENTITY);

    expect(outcome.status).toBe("committed");
    const next = moleculeOf(outcome.document, "mol_flat");
    expect(next.bonds.every((bond) => bond.display?.depthWeight === undefined)).toBe(true);
  });
});

describe("flattenSpunMolecule — ScreenPlacement parity", () => {
  it("matches projectSpin atom coordinates and depth weights when placement is supplied", () => {
    const mol = molecule(
      "mol_place",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 112, formalCharge: 0 },
        { id: "a2", element: "C", x: 160, y: 100, formalCharge: 0 },
        { id: "a3", element: "C", x: 190, y: 112, formalCharge: 0 }
      ],
      [
        { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" },
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" },
        { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" }
      ]
    );
    const document = documentWith(mol);
    const coords3d = [0, 0, 0, 1, 0.4, 1, 2, 0, 2, 3, 0.4, 3];
    const quat = quatFromAxisAngle([0, 1, 0], Math.PI / 4);
    const viewMatrix = quatToViewMatrix(quat);
    const placement: ScreenPlacement = { centerX: 250, centerY: 180, scale: 34 };
    const bondPairs: [number, number][] = [[0, 1], [1, 2], [2, 3]];

    const outcome = flattenSpunMolecule(document, "mol_place", coords3d, viewMatrix, { placement });
    expect(outcome.status).toBe("committed");

    const next = moleculeOf(outcome.document, "mol_place");
    const expected = projectSpin(coords3d, bondPairs, quat, placement);
    for (let index = 0; index < next.atoms.length; index += 1) {
      expect(next.atoms[index].x).toBeCloseTo(expected.atoms[index].sx, 6);
      expect(next.atoms[index].y).toBeCloseTo(expected.atoms[index].sy, 6);
    }
    expect(next.bonds.map((bond) => bond.display?.depthWeight))
      .toEqual(bondDepthWeights(coords3d, bondPairs, viewMatrix));
  });

  it("keeps an edge-on placed flatten inside the placement envelope instead of inflating", () => {
    const mol = molecule(
      "mol_edge",
      [
        { id: "a0", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a1", element: "C", x: 130, y: 102, formalCharge: 0 },
        { id: "a2", element: "C", x: 160, y: 100, formalCharge: 0 },
        { id: "a3", element: "C", x: 190, y: 102, formalCharge: 0 }
      ],
      [
        { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" },
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" },
        { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" }
      ]
    );
    const document = documentWith(mol);
    const coords3d = [0, 0, 0, 1, 0.05, 0, 2, 0, 0, 3, 0.05, 0];
    const quat = quatFromAxisAngle([0, 1, 0], Math.PI / 2);
    const placement: ScreenPlacement = { centerX: 240, centerY: 160, scale: 40 };
    const outcome = flattenSpunMolecule(document, "mol_edge", coords3d, quatToViewMatrix(quat), { placement });
    expect(outcome.status).toBe("committed");

    const next = moleculeOf(outcome.document, "mol_edge");
    const xs = next.atoms.map((atom) => atom.x);
    const ys = next.atoms.map((atom) => atom.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(6);
    for (const atom of next.atoms) {
      expect(Number.isFinite(atom.x)).toBe(true);
      expect(Number.isFinite(atom.y)).toBe(true);
    }
  });
});

describe.each(["C", "S", "P", "N"])("automatic %s=O spin and flatten parity", (element) => {
  it.each([undefined, "automatic", "left", "right", "center"] as const)("retains %s and uses canvas joined geometry", (side) => {
    const mol = molecule("carbonyl", [
      { id: "a", element: "C", x: 30, y: 50, formalCharge: 0 },
      { id: "b", element, x: 60, y: 20, formalCharge: 0 },
      { id: "o", element: "O", x: 100, y: 20, formalCharge: 0 }
    ], [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
      { id: "bo", fromAtomId: "b", toAtomId: "o", order: "double", ...(side ? { display: { doubleBondSide: side } } : {}) }
    ]);
    const coords = [0, 0, 0, 1, 1, 0, 2, 1, 0];
    const pairs: [number, number][] = [[0, 1], [1, 2]];
    const quat = quatFromAxisAngle([0, 1, 0], Math.PI / 6);
    const view = quatToViewMatrix(quat);
    const placement = { centerX: 300, centerY: 300, scale: 30 };
    const projection = projectSpin(coords, pairs, quat, placement);
    const weights = bondDepthWeights(coords, pairs, view);
    const overlay = spinJoinedBondFragments(mol, projection, weights);
    const outcome = flattenSpunMolecule(documentWith(mol), mol.id, coords, view, { placement });
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    const next = moleculeOf(outcome.document, mol.id);
    const centered = side === undefined || side === "automatic" || side === "center";
    expect(next.bonds[1].display?.doubleBondSide).toBe(side === "automatic" ? undefined : side);
    if (side === undefined || side === "automatic") {
      expect(projectedDoubleBondSides(mol)[1].display).toBeUndefined();
      const styled = { ...mol, bonds: mol.bonds.map((bond) => bond.order === "double"
        ? { ...bond, display: { ...bond.display, bondStyle: "bold" as const } } : bond) };
      expect(projectedDoubleBondSides(styled)[1].display).toEqual({ bondStyle: "bold" });
    }
    expect(next.atoms.map((atom) => [atom.id, atom.element, atom.formalCharge]))
      .toEqual(mol.atoms.map((atom) => [atom.id, atom.element, atom.formalCharge]));
    expect(next.bonds.map((bond) => [bond.id, bond.order, bond.fromAtomId, bond.toAtomId]))
      .toEqual(mol.bonds.map((bond) => [bond.id, bond.order, bond.fromAtomId, bond.toAtomId]));
    const page = { ...outcome.document.pages[0], objects: [next] };
    expect(JSON.stringify(planPageSvgRender(page).fragments)).toContain(`"data-double-bond-side":"${centered ? "center" : side}"`);
    expect(JSON.stringify(overlay)).toContain(`"data-double-bond-side":"${centered ? "center" : side}"`);
    if (centered) {
      const explicit = { ...mol, bonds: mol.bonds.map((bond) => bond.order === "double"
        ? { ...bond, display: { doubleBondSide: "center" as const } } : bond) };
      expect(overlay).toEqual(spinJoinedBondFragments(explicit, projection, weights));
    }
  });
});

describe("flattenSpunMolecule — styrene keeps its double bonds in place", () => {
  it("uses joined layout-engine geometry during spin and retains explicit Center on release", async () => {
    const { mol, coords3d } = await conformerFromSmiles("C=Cc1ccccc1", "mol_center");
    mol.bonds = mol.bonds.map((bond) => bond.order === "double"
      ? { ...bond, display: { ...bond.display, doubleBondSide: "center" } } : bond);
    const pairs: [number, number][] = mol.bonds.map((bond) => [
      mol.atoms.findIndex((atom) => atom.id === bond.fromAtomId),
      mol.atoms.findIndex((atom) => atom.id === bond.toAtomId)
    ]);
    const quat = quatFromAxisAngle([0, 1, 0], Math.PI / 6);
    const placement = { centerX: 300, centerY: 300, scale: 20 };
    const projection = projectSpin(coords3d, pairs, quat, placement);
    const fragments = spinJoinedBondFragments(mol, projection, bondDepthWeights(coords3d, pairs, quatToViewMatrix(quat)));
    expect(fragments).toHaveLength(mol.bonds.length);
    expect(JSON.stringify(fragments)).toContain('"data-double-bond-side":"center"');
    expect(JSON.stringify(fragments)).not.toContain("hit-target");
    const outcome = flattenSpunMolecule(documentWith(mol), mol.id, coords3d, quatToViewMatrix(quat), { placement });
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    const next = moleculeOf(outcome.document, mol.id);
    expect(next.bonds.filter((bond) => bond.order === "double").every((bond) => bond.display?.doubleBondSide === "center")).toBe(true);
    expect(next.bonds.map((bond) => bond.order)).toEqual(mol.bonds.map((bond) => bond.order));
  });
  it("flattens styrene with every double bond on its original atom pair", async () => {
    const { mol, coords3d, embedStatus } = await conformerFromSmiles("C=Cc1ccccc1", "mol_styrene");
    expect(embedStatus).toBe("ok");

    const inputDoubleBonds = mol.bonds.filter((b) => b.order === "double");
    // Vinyl C=C plus the ring's Kekulé double bonds — styrene has several.
    expect(inputDoubleBonds.length).toBeGreaterThanOrEqual(1);

    const document = documentWith(mol);
    const outcome = flattenSpunMolecule(document, "mol_styrene", coords3d, IDENTITY);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");

    const next = moleculeOf(outcome.document, "mol_styrene");

    // Same number of atoms and bonds.
    expect(next.atoms.map((a) => a.id).sort()).toEqual(mol.atoms.map((a) => a.id).sort());
    expect(next.bonds.length).toBe(mol.bonds.length);

    // The bond-order multiset is preserved (no double bond gained, lost, or downgraded).
    const orderHistogram = (m: MoleculeObject) =>
      m.bonds.reduce<Record<string, number>>((acc, b) => ((acc[b.order] = (acc[b.order] ?? 0) + 1), acc), {});
    expect(orderHistogram(next)).toEqual(orderHistogram(mol));

    // EACH double bond is still a double bond between the SAME atom pair.
    const unorderedPair = (b: { fromAtomId: string; toAtomId: string }) => [b.fromAtomId, b.toAtomId].sort().join("=");
    const inputDoublePairs = new Set(inputDoubleBonds.map(unorderedPair));
    const outputDoublePairs = new Set(next.bonds.filter((b) => b.order === "double").map(unorderedPair));
    expect(outputDoublePairs).toEqual(inputDoublePairs);

    // The rewritten molfile encodes the same number of double bonds (V2000 order code 2).
    const molfileDoubleBondCount = next.structure
      .split("\n")
      .filter((line) => /^\s{1,3}\d{1,3}\s{1,3}\d{1,3}\s{1,3}2\b/.test(line)).length;
    expect(molfileDoubleBondCount).toBe(inputDoubleBonds.length);

    // Every double bond gets an explicit side recomputed from the flattened geometry
    // (so ring double bonds draw INSIDE the ring, not outside).
    for (const bond of next.bonds.filter((b) => b.order === "double")) {
      expect(bond.display?.doubleBondSide === "left" || bond.display?.doubleBondSide === "right").toBe(true);
    }
  });

  it("ring double bonds point toward the ring interior", async () => {
    const { mol, coords3d } = await conformerFromSmiles("c1ccccc1", "mol_benzene");
    const document = documentWith(mol);
    const outcome = flattenSpunMolecule(document, "mol_benzene", coords3d, IDENTITY);
    expect(outcome.status).toBe("committed");
    const next = moleculeOf(outcome.document, "mol_benzene");

    const ringCenter = {
      x: next.atoms.reduce((s, a) => s + a.x, 0) / next.atoms.length,
      y: next.atoms.reduce((s, a) => s + a.y, 0) / next.atoms.length
    };
    const atomById = new Map(next.atoms.map((a) => [a.id, a]));
    // For each ring double bond, the assigned side must be the one facing the centroid.
    for (const bond of next.bonds.filter((b) => b.order === "double")) {
      const from = atomById.get(bond.fromAtomId)!;
      const to = atomById.get(bond.toAtomId)!;
      const ux = to.x - from.x;
      const uy = to.y - from.y;
      const len = Math.hypot(ux, uy);
      const normal = { x: -uy / len, y: ux / len }; // "left" of from→to
      const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      const towardCenter = (ringCenter.x - mid.x) * normal.x + (ringCenter.y - mid.y) * normal.y;
      const expectedSide = towardCenter >= 0 ? "left" : "right";
      expect(bond.display?.doubleBondSide).toBe(expectedSide);
    }
  });
});
