import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmptyDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { smilesListCandidates } from "@chemdraft/clipboard-adapter";
import { inspectHydrogenNormalizedIdentity, radicalDotOverlapWarnings, type InspectChemicalIdentity } from "@chemdraft/document-workflow-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { depictInWorker, type DepictInWorkerOptions, type PasteDepiction } from "./depiction2d/depict";
import { insertSmilesMolecule, SMILES_PASTE_OPTIONS, SMILES_PASTE_RADICAL_OPTIONS } from "./documentWorkflow";
import { checkedSmilesGridPaste, checkedSmilesPaste, pastedRadicalWarnings, verifySmilesPaste } from "./smilesPasteIdentity";
import { depictSmilesListForPaste } from "./smilesListPaste";
import { isotopeFixtures } from "../../../packages/document-workflow-core/src/isotopes.fixtures";

const point = { x: 200, y: 200 };
const TEMPO = "CC1(C)CCCC(C)(C)N1[O]";
const SF5 = "F[S](F)(F)(F)F";
/** Metal atoms and ions: never radicals for drawing purposes (owner ruling, 2026-12-11). */
const METALS = ["[Cu]", "[Cu+2]", "[Fe+3]", "[Co+2]", "[Mn+2]", "[Cr+3]", "[Gd+3]",
  "[Cu+2].[O-]S(=O)(=O)[O-]", "[Fe+3].[Cl-].[Cl-].[Cl-]"];
const inspect: InspectChemicalIdentity = async (_format, value, stereoReference) =>
  inspectHydrogenNormalizedIdentity(await ensureRdkit(), value, stereoReference);

beforeAll(async () => {
  installRealRdkitModuleLoader();
  await ensureRdkit();
}, 30_000);
afterAll(() => resetRdkitForTesting());

function depict(smiles: string, options: DepictInWorkerOptions = {}): Promise<PasteDepiction> {
  return depictInWorker(smiles, generateSmiles2DMolfile, () => undefined, { standardOnly: true, ...options });
}

const verified = (smiles: string) => depict(smiles, { radicals: "verified" });

const FALLBACK_WARNING = "RDKit failed to load: forced unavailable; used OpenChemLib fallback.";
/**
 * Release 1.2.5's (3ada4f8a) single-paste refusal of a radical it draws without its radical: the identity
 * check's canonical-SMILES mismatch. Wherever the branch does not draw a verified radical, it refuses so too.
 */
const releaseIdentityRefusal = (smiles: string, from: string, to: string) =>
  `SMILES paste refused: the drawn structure would change chemical identity for "${smiles}". Canonical SMILES mismatch for ` +
  `mol_clipboard_001; refusing a change to chemical identity (chemical identity): ${from} -> ${to}.`;

function refusal(promise: Promise<unknown>): Promise<Error> {
  return promise.then(() => { throw new Error("expected a refusal"); }, (error: unknown) => error as Error);
}

function pastedMolecule(document: ReturnType<typeof createEmptyDocument>): MoleculeObject {
  const molecule = document.pages[0]!.objects.find(object => object.type === "molecule");
  if (molecule?.type !== "molecule") throw new Error("no molecule");
  return molecule;
}

function radicalDots(document: ReturnType<typeof createEmptyDocument>): ElectronMarkObject[] {
  return document.pages[0]!.objects.filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && object.markKind === "radical-dot");
}

/** Verify on an empty document, then insert with the single-paste options, as MainWindow does. */
async function singlePaste(smiles: string) {
  const { depiction } = await verified(smiles);
  await verifySmilesPaste(depiction, smiles, inspect);
  return insertSmilesMolecule(createEmptyDocument(), point, depiction, smiles, SMILES_PASTE_RADICAL_OPTIONS);
}

describe("single SMILES paste with verified radicals", () => {
  it("pastes TEMPO with exactly one radical dot, on its oxygen", async () => {
    const document = await singlePaste(TEMPO);
    const molecule = pastedMolecule(document);
    const dots = radicalDots(document);
    expect(dots).toHaveLength(1);
    const oxygen = molecule.atoms.find(atom => atom.element === "O")!;
    expect(oxygen.markRadicals).toBe(1);
    expect(molecule.atoms.filter(atom => (atom.markRadicals ?? 0) > 0)).toEqual([oxygen]);
    expect(dots[0]!.anchor).toEqual({ kind: "atom", objectId: molecule.id, atomId: oxygen.id });
  }, 30_000);

  it("pastes [CH3] with its dot", async () => {
    const document = await singlePaste("[CH3]");
    expect(pastedMolecule(document).atoms).toMatchObject([{ element: "C", markRadicals: 1 }]);
    expect(radicalDots(document)).toHaveLength(1);
  }, 30_000);

  it("pastes [H] as H with a radical dot", async () => {
    const { depiction } = await verified("[H]");
    // The worker states the lone H's unpaired electron explicitly, so verification reads the committed graph.
    expect(depiction.atoms).toMatchObject([{ element: "H", markRadicals: 1 }]);
    const document = await singlePaste("[H]");
    expect(radicalDots(document)).toHaveLength(1);
  }, 30_000);

  it("verifies the same graph single paste commits: plain and radical options build the same molecule", async () => {
    for (const smiles of [TEMPO, "[H]", "[CH3]", "CCO"]) {
      const { depiction } = await verified(smiles);
      const plain = await checkedSmilesPaste(createEmptyDocument(), point, depiction, smiles, inspect);
      const radical = insertSmilesMolecule(createEmptyDocument(), point, depiction, smiles, SMILES_PASTE_RADICAL_OPTIONS);
      expect(pastedMolecule(radical).atoms).toEqual(pastedMolecule(plain).atoms);
    }
  }, 60_000);

  it("pastes SF5 with its dot on sulfur, or warns about the dot's placement; never an identity mismatch", async () => {
    const document = await singlePaste(SF5);
    const molecule = pastedMolecule(document);
    expect(molecule.atoms.find(atom => atom.element === "S")?.markRadicals).toBe(1);
    expect(radicalDots(document)).toHaveLength(1);
    for (const warning of pastedRadicalWarnings(document)) expect(warning).toMatch(/radical/i);
  }, 30_000);

  it.each(METALS)("pastes the metal %s exactly as without radicals: no dot, no refusal, no warning", async smiles => {
    const { depiction, warnings } = await verified(smiles);
    expect(depiction).toEqual((await depict(smiles)).depiction);
    expect(warnings).toBeUndefined();
    expect(depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
    const document = await singlePaste(smiles);
    expect(radicalDots(document)).toEqual([]);
    expect(pastedRadicalWarnings(document)).toEqual([]);
    expect(pastedMolecule(document).atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
  }, 30_000);

  it.each([
    ["[Cl]", [["Cl", 1]]], ["[Br]", [["Br", 1]]], ["[O]", [["O", 2]]], ["[Cl].[CH3]", [["Cl", 1], ["C", 1]]]
  ] as const)("pastes the main-group bare-atom radical %s with its dots, read from RDKit's atoms, not the molblock", async (smiles, radicals) => {
    const document = await singlePaste(smiles);
    const molecule = pastedMolecule(document);
    expect(molecule.atoms.map(atom => [atom.element, atom.markRadicals])).toEqual(radicals);
    expect(radicalDots(document)).toHaveLength(radicals.reduce((sum, [, count]) => sum + count, 0));
  }, 30_000);

  it("pastes the metal atom [Ga+] with no dots: radicals are drawn only on non-metals", async () => {
    const document = await singlePaste("[Ga+]");
    expect(pastedMolecule(document).atoms).toMatchObject([{ element: "Ga", formalCharge: 1 }]);
    expect(pastedMolecule(document).atoms[0]!.markRadicals).toBeUndefined();
    expect(radicalDots(document)).toEqual([]);
    expect(pastedRadicalWarnings(document)).toEqual([]);
  }, 30_000);

  it("draws [Na] with no dot, so the drawing would read as NaH: refused as an identity change, never as a radical", async () => {
    const { depiction } = await verified("[Na]");
    expect(depiction.atoms).toEqual([expect.objectContaining({ element: "Na", charge: 0 })]);
    expect(depiction.atoms[0]!.markRadicals).toBeUndefined();
    const error = await refusal(singlePaste("[Na]"));
    expect(error.message).toContain("[Na] -> [NaH]");
    expect((error as { radicalRepresentationRefusal?: boolean }).radicalRepresentationRefusal).toBeUndefined();
  }, 30_000);

  it("reads radicals of the SMILES laid out when explicit [H] atoms are folded away", async () => {
    // [H]OC[CH2] folds to OC[CH2] before layout; the radical stays on the carbon.
    const document = await singlePaste("[H]OC[CH2]");
    expect(pastedMolecule(document).atoms.map(atom => [atom.element, atom.markRadicals])).toEqual([["O", undefined], ["C", undefined], ["C", 1]]);
    expect(radicalDots(document)).toHaveLength(1);
  }, 30_000);

  it("places TEMPO's dot beside its oxygen at the mark distance, nearer it than any other atom, with no overlap warning", async () => {
    const document = await singlePaste(TEMPO);
    const molecule = pastedMolecule(document);
    const [dot] = radicalDots(document);
    const centre = { x: dot!.x + dot!.width / 2, y: dot!.y + dot!.height / 2 };
    const at = (atom: typeof molecule.atoms[number]) => { const point = transformPointForObject(molecule, atom);
      return Math.hypot(point.x - centre.x, point.y - centre.y); };
    const oxygen = molecule.atoms.find(atom => atom.element === "O")!;
    const bondLength = Number(molecule.style.bondLengthPx);
    // Just outside the O label (about 13 px), never out at the next bond position (a full bond length).
    expect(at(oxygen)).toBeGreaterThan(10);
    expect(at(oxygen)).toBeLessThan(16);
    expect(at(oxygen)).toBeLessThan(bondLength * 0.75);
    for (const other of molecule.atoms.filter(atom => atom !== oxygen)) expect(at(other)).toBeGreaterThan(at(oxygen) * 1.5);
    expect(pastedRadicalWarnings(document)).toEqual([]);
    expect(radicalDotOverlapWarnings(document.pages[0]!.objects, molecule)).toEqual([]);
  }, 30_000);

  it("draws [HH] as release does and refuses it as release does, never as H•", async () => {
    expect(await verified("[HH]")).toEqual(await depict("[HH]"));
    expect((await refusal(singlePaste("[HH]"))).message).toBe(releaseIdentityRefusal("[HH]", "[HH]", "[H]"));
  }, 30_000);

  it("draws more than two unpaired electrons on one atom as release does, and the identity check refuses it", async () => {
    for (const smiles of ["[C]", "[H][C]"]) {
      expect(await verified(smiles)).toEqual(await depict(smiles));
      expect((await refusal(singlePaste(smiles))).message).toMatch(/^SMILES paste refused: the drawn structure would change chemical identity/);
    }
  }, 30_000);

  it("leaves closed-shell paste unchanged", async () => {
    expect(await verified("CCO")).toEqual(await depict("CCO"));
  }, 30_000);
});

describe("outside single SMILES paste, radicals behave exactly as on release", () => {
  it("draws a radical SMILES without the opt-in as release does: no radical marks, no refusal", async () => {
    for (const smiles of [SF5, TEMPO, "[Cl]", "[H]", "[CH3]"]) {
      const { depiction } = await depict(smiles);
      expect(depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
    }
  }, 30_000);

  describe("with RDKit unavailable (the OpenChemLib fallback)", () => {
    const unavailable = { rdkitLoadFailure: "forced unavailable" } as const;
    it.each([[TEMPO, TEMPO, "CC1(C)CCCC(C)(C)N1O"], ["[CH3]", "[CH3]", "C"]] as const)(
      "draws %s with no radical, with or without the opt-in, and single paste refuses it as release does", async (smiles, from, to) => {
        const plain = await depict(smiles, unavailable);
        expect(await depict(smiles, { radicals: "verified", ...unavailable })).toEqual(plain);
        expect(plain.depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
        const { depiction } = await depict(smiles, { radicals: "verified", ...unavailable });
        expect((await refusal(verifySmilesPaste(depiction, smiles, inspect))).message).toBe(releaseIdentityRefusal(smiles, from, to));
      }, 30_000);

    it("pastes closed-shell [NH4+] with the fallback warning", async () => {
      for (const options of [{}, { radicals: "verified" as const }]) {
        const result = await depict("[NH4+]", { ...options, ...unavailable });
        expect(result.depiction.atoms).toMatchObject([{ element: "N", charge: 1 }]);
        expect(result.depiction.atoms[0]!.markRadicals).toBeUndefined();
        expect(result.warnings).toEqual([FALLBACK_WARNING]);
      }
    }, 30_000);

    it("pastes [Cu+2] closed-shell, as the ruling says, and still pastes closed-shell organic text", async () => {
      for (const options of [{}, { radicals: "verified" as const }]) {
        const copper = await depict("[Cu+2]", { ...options, ...unavailable });
        expect(copper.depiction.atoms).toMatchObject([{ element: "Cu", charge: 2 }]);
        expect(copper.depiction.atoms[0]!.markRadicals).toBeUndefined();
        expect(copper.warnings).toEqual(["RDKit failed to load: forced unavailable; used OpenChemLib fallback."]);
        expect((await depict("CCO", { ...options, ...unavailable })).depiction.atoms).toHaveLength(3);
      }
    }, 30_000);
  });

  it("list paste draws a radical line as release does, with no marks, and the grid's identity check refuses it", async () => {
    const text = `CCO\nCCN\n${TEMPO}`;
    const result = await depictSmilesListForPaste(text, smilesListCandidates(text));
    expect(result?.failures).toEqual([]);
    expect(result?.entries.map(entry => entry.smiles)).toEqual(["CCO", "CCN", TEMPO]);
    expect(result?.entries.every(entry => entry.depiction.atoms.every(atom => atom.markRadicals === undefined))).toBe(true);
    const grid = await checkedSmilesGridPaste(createEmptyDocument(), point, result!.entries, inspect);
    expect(grid.failures.map(failure => failure.input)).toEqual([TEMPO]);
  }, 60_000);

  it("pastes metal lines in a list as before, with no dot and no refusal", async () => {
    const text = METALS.join("\n");
    const result = await depictSmilesListForPaste(text, smilesListCandidates(text));
    expect(result?.failures).toEqual([]);
    expect(result?.entries.map(entry => entry.smiles)).toEqual(METALS);
    expect(result?.entries.every(entry => entry.depiction.atoms.every(atom => atom.markRadicals === undefined))).toBe(true);
  }, 60_000);

  it("keeps grid paste closed-shell: SMILES_PASTE_OPTIONS is unchanged and the grid never admits a radical depiction", async () => {
    expect(SMILES_PASTE_OPTIONS).toEqual({ openUnspecifiedDoubleBonds: true });
    const { depiction } = await verified("CCO");
    const grid = await checkedSmilesGridPaste(createEmptyDocument(), point, [{ smiles: "CCO", depiction }], inspect);
    expect(grid.failures).toEqual([]);
  }, 30_000);
});

/** Fable's acceptance list for the narrowed radicals job (run-20261211-230856-99d50e), case by case. */
describe("acceptance: radical cases in single, list and plugin mode, with RDKit healthy or failed", () => {
  /** Each radical case with release's identity-check reading: [from, to] of its single-paste refusal. */
  const radicalCases = [
    ["[CH3]", "[CH3]", "C"], [TEMPO, TEMPO, "CC1(C)CCCC(C)(C)N1O"], ["[O]", "[O]", "O"], ["[Cu+2].[CH3]", "[CH3].[Cu+2]", "C.[Cu+2]"]
  ] as const;
  const unavailable = { rdkitLoadFailure: "forced unavailable" } as const;

  describe("RDKit healthy, single paste", () => {
    it("[CH3] pastes with 1 dot", async () => {
      const document = await singlePaste("[CH3]");
      expect(pastedMolecule(document).atoms).toMatchObject([{ element: "C", markRadicals: 1 }]);
      expect(radicalDots(document)).toHaveLength(1);
    }, 30_000);

    it("TEMPO pastes with 1 dot, on O", async () => {
      const document = await singlePaste(TEMPO);
      const molecule = pastedMolecule(document);
      const oxygen = molecule.atoms.find(atom => atom.element === "O")!;
      expect(molecule.atoms.filter(atom => (atom.markRadicals ?? 0) > 0)).toEqual([oxygen]);
      expect(oxygen.markRadicals).toBe(1);
      expect(radicalDots(document).map(dot => dot.anchor)).toEqual([{ kind: "atom", objectId: molecule.id, atomId: oxygen.id }]);
    }, 30_000);

    it("[O] pastes with 2 dots", async () => {
      const document = await singlePaste("[O]");
      expect(pastedMolecule(document).atoms).toMatchObject([{ element: "O", markRadicals: 2 }]);
      expect(radicalDots(document)).toHaveLength(2);
    }, 30_000);

    it("[Cu+2] pastes with no dot", async () => {
      const document = await singlePaste("[Cu+2]");
      expect(pastedMolecule(document).atoms).toMatchObject([{ element: "Cu", formalCharge: 2 }]);
      expect(pastedMolecule(document).atoms[0]!.markRadicals).toBeUndefined();
      expect(radicalDots(document)).toEqual([]);
    }, 30_000);

    it("[Cu+2].[CH3] pastes with 1 dot on C and none on Cu", async () => {
      const document = await singlePaste("[Cu+2].[CH3]");
      const molecule = pastedMolecule(document);
      const carbon = molecule.atoms.find(atom => atom.element === "C")!;
      expect(molecule.atoms.find(atom => atom.element === "Cu")!.markRadicals).toBeUndefined();
      expect(carbon.markRadicals).toBe(1);
      expect(radicalDots(document).map(dot => dot.anchor)).toEqual([{ kind: "atom", objectId: molecule.id, atomId: carbon.id }]);
    }, 30_000);

    it("[HH] is refused as release refuses it, never drawn as H with a dot", async () => {
      expect((await refusal(singlePaste("[HH]"))).message).toBe(releaseIdentityRefusal("[HH]", "[HH]", "[H]"));
    }, 30_000);
  });

  describe("list and plugin mode (no single-paste opt-in): exactly release", () => {
    it.each(radicalCases)("draws %s with no radical mark, as release does", async smiles => {
      expect((await depict(smiles)).depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
      const text = `CCO\n${smiles}`;
      const result = await depictSmilesListForPaste(text, smilesListCandidates(text));
      expect(result?.failures).toEqual([]);
      expect(result?.entries.map(entry => entry.smiles)).toEqual(["CCO", smiles]);
      expect(result?.entries[1]!.depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
    }, 60_000);

    it("pastes [Cu+2] in a list with no dot", async () => {
      const text = "CCO\n[Cu+2]";
      const result = await depictSmilesListForPaste(text, smilesListCandidates(text));
      expect(result?.failures).toEqual([]);
      expect(result?.entries.map(entry => entry.smiles)).toEqual(["CCO", "[Cu+2]"]);
      expect(result?.entries[1]!.depiction.atoms).toEqual([expect.objectContaining({ element: "Cu", charge: 2 })]);
      expect(result?.entries[1]!.depiction.atoms[0]!.markRadicals).toBeUndefined();
    }, 60_000);
  });

  describe("RDKit failed to load (the OpenChemLib fallback)", () => {
    it.each(radicalCases)("draws %s as release does, with or without the opt-in, and single paste refuses it as release does",
      async (smiles, from, to) => {
        const { depiction } = await depict(smiles, unavailable);
        expect(await depict(smiles, { radicals: "verified", ...unavailable })).toEqual(await depict(smiles, unavailable));
        expect(depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
        expect((await refusal(verifySmilesPaste(depiction, smiles, inspect))).message).toBe(releaseIdentityRefusal(smiles, from, to));
      }, 30_000);

    it("refuses [HH] by the hydrogen check, never drawing H with a dot", async () => {
      for (const options of [{}, { radicals: "verified" as const }]) {
        await expect(depict("[HH]", { ...options, ...unavailable })).rejects.toThrow(
          'SMILES "[HH]" would lose a hydrogen that the input writes at bracket atom [HH] (atom 1); refusing rather than changing the structure.');
      }
    }, 30_000);

    it.each(["[Cu+2]", "[NH4+]", "[Na+].[O-]C(C)=O", ...isotopeFixtures.map(fixture => fixture.smiles)])(
      "pastes closed-shell %s with the fallback warning", async smiles => {
        for (const options of [{}, { radicals: "verified" as const }]) {
          const result = await depict(smiles, { ...options, ...unavailable });
          expect(result.warnings).toEqual([FALLBACK_WARNING]);
          expect(result.depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
        }
      }, 30_000);

    it("covers the 14 isotope fixtures", () => {
      expect(isotopeFixtures).toHaveLength(14);
    });
  });
});

describe("main-group metal salts and halides paste with no dots, as on release (healthy RDKit)", () => {
  const LEAD_ACETATE = "CC(=O)[O-].CC(=O)[O-].[Pb+2]";
  const SALTS = [LEAD_ACETATE, "Cl[Sn]Cl", "[Bi+3]"];

  it.each(SALTS)("single paste draws %s with no dot, no refusal and no warning", async smiles => {
    const { depiction, warnings } = await verified(smiles);
    expect(warnings).toBeUndefined();
    expect(depiction.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
    const document = await singlePaste(smiles);
    expect(radicalDots(document)).toEqual([]);
    expect(pastedRadicalWarnings(document)).toEqual([]);
    expect(pastedMolecule(document).atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
  }, 30_000);

  it("list paste draws every line with no dot and no refusal", async () => {
    const text = SALTS.join("\n");
    const result = await depictSmilesListForPaste(text, smilesListCandidates(text));
    expect(result?.failures).toEqual([]);
    expect(result?.entries.map(entry => entry.smiles)).toEqual(SALTS);
    expect(result?.entries.every(entry => entry.depiction.atoms.every(atom => atom.markRadicals === undefined))).toBe(true);
  }, 60_000);
});
