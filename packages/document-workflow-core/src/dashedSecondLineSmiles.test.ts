// The purity boundary scans src imports as production dependencies.
import { describe, expect, it } from "../../../node_modules/vitest";
import { createEmptyDocument, dashedSecondLineWriterWarning, type MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installNodeRdkitModuleLoader } from "../../rdkit-adapter/src/node";
import { createSmilesMolecule } from "./molecule";
import { moleculeSmiles } from "./moleculeSmiles";

/** Propene with its C=C drawn with one dashed line. */
function propene(): MoleculeObject {
  const molecule = createSmilesMolecule(createEmptyDocument(), { x: 200, y: 200 }, depictSmiles2D("C=CC"), "C=CC");
  return { ...molecule, bonds: molecule.bonds.map(bond => bond.order === "double"
    ? { ...bond, display: { ...bond.display, bondStyle: "dashed-second-line" as const } } : bond) };
}
const own = dashedSecondLineWriterWarning("SMILES");
const ownWarnings = (warnings: { message: string }[]) => warnings.filter(warning => warning.message === own);

describe("SMILES of a double bond with one dashed line", () => {
  it("warns once through the stored-SMILES fallback when no engine is available", async () => {
    const warnings: Parameters<typeof moleculeSmiles>[2] = [];
    expect(await moleculeSmiles(propene(), 0, warnings, undefined)).toBe("C=CC");
    expect(ownWarnings(warnings)).toHaveLength(1);
  });

  it("warns once through the native writer a three-electron radical needs", async () => {
    installNodeRdkitModuleLoader();
    const molecule = propene();
    const methyl = molecule.atoms.find(atom => molecule.bonds.filter(bond =>
      bond.fromAtomId === atom.id || bond.toAtomId === atom.id).every(bond => bond.order === "single"))!;
    const radical = { ...molecule, atoms: molecule.atoms.map(atom => atom === methyl ? { ...atom, markRadicals: 3 } : atom) };
    const warnings: Parameters<typeof moleculeSmiles>[2] = [];
    await moleculeSmiles(radical, 0, warnings, computeStructureIdentifiers);
    expect(ownWarnings(warnings)).toHaveLength(1);
  });

  it("warns once through the engine, as before", async () => {
    installNodeRdkitModuleLoader();
    const warnings: Parameters<typeof moleculeSmiles>[2] = [];
    expect(await moleculeSmiles(propene(), 0, warnings, computeStructureIdentifiers)).toBe("C=CC");
    expect(ownWarnings(warnings)).toHaveLength(1);
  });
});
