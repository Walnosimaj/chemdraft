import type { MoleculeObject } from "@chemdraft/chem-core";
import { chemicalIdentityMolfile } from "@chemdraft/document-workflow-core";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import type { RecognitionWarning } from "@chemdraft/plugin-api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createPhase4Document } from "../documentWorkflow";
import { registerRdkitWasmLoader } from "../rdkitWasmLoader";
import { molfileWithoutEitherDoubleBonds, preparePluginStructureRecognition } from "./pluginStructureRecognition";
import type { StructureRecognitionOutcome } from "./structureRecognitionEngine";

/*
 * Stereo the recognizer reported but the structure to insert does not keep must be named in the
 * review, whatever the reason (AGENTS.md sections 4.5 and 7). The recognitions are mocked (no model);
 * the chemistry is real RDKit, reached through the app's own loader path with only the WASM source
 * swapped for the Node one, as in pluginStructureRecognition.rdkit.test.ts.
 */
vi.mock("../rdkitWasmLoader", async () => {
  const { installRealRdkitModuleLoader } = await import("@chemdraft/rdkit-adapter/testing");
  return { registerRdkitWasmLoader: vi.fn(() => installRealRdkitModuleLoader()) };
});

type Recognized = Extract<StructureRecognitionOutcome, { status: "recognized" }>;
type Atom = readonly [element: string, x: number, y: number, charge?: number];
type Bond = readonly [from: number, to: number, order: number, stereo?: number];

/** A V2000 molfile as MolScribe returns one: 1-based bond atoms, charges on an M  CHG line. */
function v2000(name: string, atoms: readonly Atom[], bonds: readonly Bond[]): string {
  const number = (value: number) => value.toFixed(4).padStart(10);
  const field = (value: number) => String(value).padStart(3);
  const charged = atoms.flatMap(([, , , charge], index) => (charge ? [[index + 1, charge] as const] : []));
  return [
    name,
    "  MolScribe",
    "",
    `${field(atoms.length)}${field(bonds.length)}  0  0  0  0            999 V2000`,
    ...atoms.map(([element, x, y]) =>
      `${number(x)}${number(y)}${number(0)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`),
    ...bonds.map(([from, to, order, stereo = 0]) => `${field(from)}${field(to)}${field(order)}${field(stereo)}`),
    ...(charged.length
      ? [`M  CHG${field(charged.length)}${charged.map(([atom, charge]) => ` ${field(atom)} ${field(charge)}`).join("")}`]
      : []),
    "M  END"
  ].join("\n");
}

// (E)-but-2-en-1-ol drawn trans, its double bond written "either": the E/Z the image shows was lost
// on a double bond with no abbreviation anywhere (upstream's _verify_chirality leaves the label
// without stereo atoms, and RDKit then writes "either").
const crotylAlcoholAtoms: readonly Atom[] = [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 2.598, 0], ["C", 3.897, 0.75], ["O", 5.196, 0]
];
const crotylAlcoholEzLost = v2000("Recognized crotyl alcohol", crotylAlcoholAtoms, [
  [1, 2, 1], [2, 3, 2, 3], [3, 4, 1], [4, 5, 1]
]);
const crotylAlcoholEzKept = v2000("Recognized crotyl alcohol", crotylAlcoholAtoms, [
  [1, 2, 1], [2, 3, 2], [3, 4, 1], [4, 5, 1]
]);

// The same lost E/Z beside an R group the reading kept as a labelled atom (not expanded).
const rGroupEzLost = v2000("Recognized R-substituted crotyl alcohol", [
  ["R", -1.299, 0.75], ...crotylAlcoholAtoms
], [[1, 2, 1], [2, 3, 1], [3, 4, 2, 3], [4, 5, 1], [5, 6, 1]]);

// (E)-but-2-enoate, charged, with the same lost E/Z: the check must leave its charge alone.
const crotonateEzLost = v2000("Recognized crotonate", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 2.598, 0], ["C", 3.897, 0.75], ["O", 3.897, 2.25], ["O", 5.196, 0, -1]
], [[1, 2, 1], [2, 3, 2, 3], [3, 4, 1], [4, 5, 2], [4, 6, 1]]);

// 2-aminobutan-2-ol drawn as N-C(OH) with "Me" and "Et" labels, a wedge to Me. Two labels on one
// centre are two alike `*` neighbours to upstream's _verify_chirality, so the model's own conversion
// drops the centre's stereo before any SMILES is written: neither the SMILES nor the molfile has it.
// Atoms: N1, C2 (the centre), O3, C4 (Me), C5-C6 (Et).
const twoLabelCentre = v2000("Recognized 2-aminobutan-2-ol", [
  ["N", 0, 0], ["C", 1.299, 0.75], ["O", 1.299, 2.25], ["C", 2.598, 1.5], ["C", 2.598, 0], ["C", 3.897, 0.75]
], [[1, 2, 1], [2, 3, 1], [2, 4, 1], [2, 5, 1], [5, 6, 1]]);
const twoLabelRaw: Pick<Recognized, "atoms" | "bonds"> = {
  atoms: [
    { index: 0, symbol: "N", x: 0.1, y: 0.6, confidence: 0.95 },
    { index: 1, symbol: "C", x: 0.4, y: 0.5, confidence: 0.95 },
    { index: 2, symbol: "O", x: 0.4, y: 0.2, confidence: 0.95 },
    { index: 3, symbol: "[Me]", x: 0.7, y: 0.3, confidence: 0.9 },
    { index: 4, symbol: "[Et]", x: 0.7, y: 0.6, confidence: 0.9 }
  ],
  bonds: [
    { begin: 0, end: 1, bondType: "single", confidence: 0.95 },
    { begin: 1, end: 2, bondType: "single", confidence: 0.95 },
    { begin: 1, end: 3, bondType: "solid wedge", confidence: 0.9 },
    { begin: 1, end: 4, bondType: "single", confidence: 0.9 }
  ]
};

// (R)-butan-2-ol with a wedge the reading kept. Atoms: C1, C2 (the centre), O3, C4, C5.
const butanolWedgeKept = v2000("Recognized butan-2-ol", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["O", 1.299, 2.25], ["C", 2.598, 0], ["C", 3.897, 0.75]
], [[2, 1, 1, 1], [2, 3, 1], [2, 4, 1], [4, 5, 1]]);

// 2-methylpropan-1-ol with a wedge drawn at C2, which cannot be a stereocentre (two methyls).
const isobutanolNeedlessWedge = v2000("Recognized isobutanol", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 1.299, 2.25], ["C", 2.598, 0], ["O", 3.897, 0.75]
], [[2, 1, 1, 1], [2, 3, 1], [2, 4, 1], [4, 5, 1]]);

const singleBonds = (pairs: readonly (readonly [number, number])[]): Recognized["bonds"] =>
  pairs.map(([begin, end]) => ({ begin, end, bondType: "single", confidence: 0.95 }));

function recognized(smiles: string, molfile: string, extra: Partial<Recognized> = {}): Recognized {
  return {
    status: "recognized",
    smiles,
    molfile,
    confidence: 0.91,
    atoms: [],
    bonds: [],
    agreement: { runs: 5, agreeing: 5, invalidRuns: 0, scalesPx: [800, 900, 1000, 1100, 1200] },
    elapsedMs: 80,
    engine: { name: "MolScribe", molscribeCommit: "abc123", modelSha256: "a".repeat(64) },
    ...extra
  };
}

const image = {
  mediaType: "image/png" as const,
  bytes: new Uint8Array([137, 80, 78, 71]),
  width: 120,
  height: 80,
  source: "file" as const,
  fileName: "structure.png"
};

/** The proposal as the app builds it: the default (RDKit) validator, and so the stereo check. */
async function prepare(outcome: Recognized) {
  const prepared = await preparePluginStructureRecognition(outcome, image, createPhase4Document());
  if (prepared.status !== "recognized") throw new Error(`expected a recognized result, got ${JSON.stringify(prepared)}`);
  return prepared.result;
}

/** The same proposal built with a stereo reader that cannot read anything, so the check finds nothing. */
async function prepareUnchecked(outcome: Recognized) {
  const prepared = await preparePluginStructureRecognition(
    outcome, image, createPhase4Document(), async () => ({ valid: true, errors: [], warnings: [] }),
    async () => {
      throw new Error("no stereo reader");
    }
  );
  if (prepared.status !== "recognized") throw new Error(`expected a recognized result, got ${JSON.stringify(prepared)}`);
  return prepared.result;
}

function insertedMolecule(result: Awaited<ReturnType<typeof prepare>>): MoleculeObject {
  const patch = result.proposedPatch?.patch;
  if (patch?.op !== "addObject" || patch.object.type !== "molecule") throw new Error("expected an addObject molecule patch");
  return patch.object as MoleculeObject;
}

/** Canonical isomeric SMILES, total formal charge and radical electrons, read by RDKit. */
async function chemistry(molfile: string): Promise<{ smiles: string; charge: number; radicals: number }> {
  const rdkit = await ensureRdkit();
  const molecule = rdkit.get_mol(molfile, JSON.stringify({ removeHs: false }));
  if (!molecule) throw new Error("RDKit could not read the molfile");
  try {
    const graph = JSON.parse(molecule.get_json!()) as {
      defaults?: { atom?: { chg?: number; nRad?: number } };
      molecules: { atoms: { chg?: number; nRad?: number }[] }[];
    };
    const atoms = graph.molecules.flatMap((part) => part.atoms);
    return {
      smiles: molecule.get_smiles!(),
      charge: atoms.reduce((sum, atom) => sum + (atom.chg ?? graph.defaults?.atom?.chg ?? 0), 0),
      radicals: atoms.reduce((sum, atom) => sum + (atom.nRad ?? graph.defaults?.atom?.nRad ?? 0), 0)
    };
  } finally {
    molecule.delete();
  }
}

async function rdkitSmiles(molfile: string): Promise<string> {
  return (await chemistry(molfile)).smiles;
}

const codes = (warnings: readonly RecognitionWarning[]) => warnings.map((warning) => warning.code);
const stereoCodes = (warnings: readonly RecognitionWarning[]) =>
  codes(warnings).filter((code) => code.startsWith("recognition.stereo_"));

beforeAll(async () => {
  resetRdkitForTesting();
  registerRdkitWasmLoader();
});

afterAll(() => {
  resetRdkitForTesting();
});

describe("stereo the reading had and the structure to insert lost is named in the review", () => {
  it("warns when an E/Z mark is lost on a double bond away from any abbreviation", async () => {
    const outcome = recognized("CC=CCO", crotylAlcoholEzLost, {
      bonds: singleBonds([[0, 1], [2, 3], [3, 4]]).concat({ begin: 1, end: 2, bondType: "double", confidence: 0.95 })
    });

    const result = await prepare(outcome);

    const warning = result.warnings.find((entry) => entry.code === "recognition.stereo_dropped.ez");
    expect(warning?.message).toBe(
      "An E/Z (cis/trans) mark on a double bond (between atom 2 (C) and atom 3 (C)) could not be kept; " +
        "check the double-bond geometry."
    );
    expect(result.proposedPatch?.warnings).toContainEqual(warning);
    // Only the E/Z was lost: no tetrahedral warning, and the check could run.
    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    // The result is still proposed, still for review.
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    // The warning only reports: the structure to insert is what the molfile says (no E/Z invented),
    // and the same as it is without the check.
    const inserted = insertedMolecule(result);
    const before = await chemistry(crotylAlcoholEzLost);
    const after = await chemistry(chemicalIdentityMolfile(inserted));
    expect(after).toEqual(before);
    expect(after.smiles).toBe("CC=CCO");
    const unchecked = insertedMolecule(await prepareUnchecked(outcome));
    expect({ atoms: inserted.atoms, bonds: inserted.bonds }).toEqual({ atoms: unchecked.atoms, bonds: unchecked.bonds });
  }, 60_000);

  it("warns when a stereocentre carrying two abbreviations lost its stereo in the model's own conversion", async () => {
    const outcome = recognized("CCC(C)(N)O", twoLabelCentre, {
      ...twoLabelRaw,
      warnings: [{ code: "abbreviation_expanded", message: "Abbreviations expanded into atoms: Me, Et. Check they were read correctly." }]
    });

    const result = await prepare(outcome);

    const warning = result.warnings.find((entry) => entry.code === "recognition.stereo_dropped.atom");
    expect(warning?.message).toBe("A stereo mark (wedge, hash or chirality) at atom 2 (C) could not be kept; check the stereochemistry.");
    expect(result.proposedPatch?.warnings).toContainEqual(warning);
    expect(codes(result.warnings)).toEqual(["recognition.abbreviation_expanded", "recognition.stereo_dropped.atom"]);
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    const before = await chemistry(twoLabelCentre);
    const after = await chemistry(chemicalIdentityMolfile(insertedMolecule(result)));
    expect(after).toEqual(before);
    expect(after.smiles).not.toContain("@");
  }, 60_000);

  it("says the wedges could not be compared when they cannot be restated on the molfile and the centre is kept", async () => {
    // The same centre as above, but the molfile keeps its wedge (to the Me atom), so the structure to
    // insert keeps the configuration and nothing is lost. The image's wedge ends at the "[Me]" label, and
    // the centre has two expanded labels, so the wedge cannot be restated at MolScribe's coordinates and
    // the configuration it defines cannot be compared: that has to be said, not skipped.
    const wedgeToMe = v2000("Recognized 2-aminobutan-2-ol", [
      ["N", 0, 0], ["C", 1.299, 0.75], ["O", 1.299, 2.25], ["C", 2.598, 1.5], ["C", 2.598, 0], ["C", 3.897, 0.75]
    ], [[1, 2, 1], [2, 3, 1], [2, 4, 1, 1], [2, 5, 1], [5, 6, 1]]);
    const smiles = await rdkitSmiles(wedgeToMe);
    expect(smiles).toContain("@");
    const outcome = recognized(smiles, wedgeToMe, {
      ...twoLabelRaw,
      warnings: [{ code: "abbreviation_expanded", message: "Abbreviations expanded into atoms: Me, Et. Check they were read correctly." }]
    });

    const result = await prepare(outcome);

    const unchecked = result.warnings.filter((entry) => entry.code === "recognition.stereo_unchecked");
    expect(unchecked).toHaveLength(1);
    expect(unchecked[0]?.message).toContain("could not compare the configurations the wedges and hashes read in the image define");
    expect(unchecked[0]?.message).toContain("check the stereochemistry");
    expect(result.proposedPatch?.warnings).toContainEqual(unchecked[0]);
    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_unchecked"]);
    const before = await chemistry(wedgeToMe);
    const after = await chemistry(chemicalIdentityMolfile(insertedMolecule(result)));
    expect(after).toEqual(before);
    expect(after.smiles).toContain("@");
  }, 60_000);

  it("adds no stereo warning when the structure to insert keeps every defined E/Z and stereocentre", async () => {
    const alkene = await prepare(recognized(await rdkitSmiles(crotylAlcoholEzKept), crotylAlcoholEzKept));
    const centre = await prepare(recognized(await rdkitSmiles(butanolWedgeKept), butanolWedgeKept, {
      bonds: [{ begin: 1, end: 0, bondType: "solid wedge", confidence: 0.9 }, ...singleBonds([[1, 2], [1, 3], [3, 4]])]
    }));
    // A wedge at an atom that cannot be a stereocentre marks nothing to lose.
    const needless = await prepare(recognized(await rdkitSmiles(isobutanolNeedlessWedge), isobutanolNeedlessWedge, {
      bonds: [{ begin: 1, end: 0, bondType: "solid wedge", confidence: 0.9 }, ...singleBonds([[1, 2], [1, 3], [3, 4]])]
    }));

    expect(stereoCodes(alkene.warnings)).toEqual([]);
    expect(stereoCodes(centre.warnings)).toEqual([]);
    expect(stereoCodes(needless.warnings)).toEqual([]);
    expect((await chemistry(chemicalIdentityMolfile(insertedMolecule(alkene)))).smiles).toBe("C/C=C/CO");
    expect((await chemistry(chemicalIdentityMolfile(insertedMolecule(centre)))).smiles).toBe(await rdkitSmiles(butanolWedgeKept));
  }, 60_000);

  it("leaves the inserted structure's canonical SMILES, charge and radicals as they are", async () => {
    const outcome = recognized("CC=CC(=O)[O-]", crotonateEzLost);

    const checked = insertedMolecule(await prepare(outcome));
    const unchecked = insertedMolecule(await prepareUnchecked(outcome));

    const before = await chemistry(crotonateEzLost);
    const withCheck = await chemistry(chemicalIdentityMolfile(checked));
    const withoutCheck = await chemistry(chemicalIdentityMolfile(unchecked));
    expect(before).toEqual({ smiles: "CC=CC(=O)[O-]", charge: -1, radicals: 0 });
    expect(withCheck).toEqual(before);
    expect(withoutCheck).toEqual(before);
    expect(checked.atoms.map((atom) => atom.formalCharge ?? 0)).toEqual(unchecked.atoms.map((atom) => atom.formalCharge ?? 0));
    expect({ atoms: checked.atoms, bonds: checked.bonds }).toEqual({ atoms: unchecked.atoms, bonds: unchecked.bonds });
  }, 60_000);

  it("still checks a reading that keeps an R group", async () => {
    const result = await prepare(recognized("*CC=CCO", rGroupEzLost));

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    expect(result.warnings.find((warning) => warning.code === "recognition.stereo_dropped.ez")?.message).toContain(
      "between atom 3 (C) and atom 4 (C)"
    );
  }, 60_000);

  it("merges the engine's own dropped-E/Z warning with the host's under one code, both kept", async () => {
    const engineMessage =
      "An E/Z (cis/trans) mark on a double bond next to an abbreviation could not be kept; check the double-bond geometry.";
    const result = await prepare(recognized("CC=CCO", crotylAlcoholEzLost, {
      warnings: [{ code: "ez_dropped_at_abbreviation", message: engineMessage }]
    }));

    expect(result.warnings.filter((warning) => warning.code === "recognition.stereo_dropped.ez")).toEqual([{
      code: "recognition.stereo_dropped.ez",
      message: `${engineMessage} An E/Z (cis/trans) mark on a double bond (between atom 2 (C) and atom 3 (C)) could not be kept; ` +
        "check the double-bond geometry."
    }]);
  }, 60_000);

  it("says the stereo could not be checked when the chemistry engine cannot read it, and still proposes the result", async () => {
    const prepared = await preparePluginStructureRecognition(
      recognized("CC=CCO", crotylAlcoholEzLost),
      image,
      createPhase4Document(),
      async () => ({ valid: true, errors: [], warnings: [] }),
      async () => {
        throw new Error("engine unavailable");
      }
    );

    if (prepared.status !== "recognized") throw new Error("expected a recognized result");
    expect(prepared.result.warnings).toContainEqual({
      code: "recognition.stereo_unchecked",
      message:
        "ChemDraft could not compare the recognized stereochemistry with the structure to insert (engine unavailable); " +
        "check the stereochemistry."
    });
    expect(prepared.result.proposedPatch?.requiresUserApproval).toBe(true);
  });
});

/** MolScribe's raw atoms for a molfile whose atoms are all drawn element atoms, in molfile order. */
const rawAtoms = (symbols: readonly string[]): Recognized["atoms"] =>
  symbols.map((symbol, index) => ({ index, symbol, x: 0.1 * index, y: 0.5, confidence: 0.95 }));
const wedge = (begin: number, end: number): Recognized["bonds"][number] =>
  ({ begin, end, bondType: "solid wedge", confidence: 0.9 });

// A substituted epoxide, CCC1(C)O[C@@H]1F with both ring carbons wedged to the oxygen: two
// stereocentres whose wedges end on the same atom. The molfile kept only C6's wedge.
// Atoms: C1-C2 (Et), C3 (ring, Me and Et), C4 (Me), O5, C6 (ring CH), F7.
const epoxideOneWedgeKept = v2000("Recognized epoxide", [
  ["C", -2.598, 0.75], ["C", -1.299, 0], ["C", 0, 0], ["C", 0, -1.5], ["O", 0.75, 1.299], ["C", 1.5, 0], ["F", 2.799, -0.75]
], [[1, 2, 1], [2, 3, 1], [3, 4, 1], [3, 5, 1], [3, 6, 1], [6, 5, 1, 1], [6, 7, 1]]);
const epoxideRaw: Pick<Recognized, "atoms" | "bonds"> = {
  atoms: rawAtoms(["C", "C", "C", "C", "O", "C", "F"]),
  bonds: [...singleBonds([[0, 1], [1, 2], [2, 3], [2, 5], [5, 6]]), wedge(2, 4), wedge(5, 4)]
};

// 4-methylhexan-2-ol with a wedge at C5 (the 4-position); the SMILES puts its one centre at C2.
const methylHexanolWedgeAtC5 = v2000("Recognized 4-methylhexan-2-ol", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["O", 1.299, 2.25], ["C", 2.598, 0], ["C", 3.897, 0.75], ["C", 3.897, 2.25],
  ["C", 5.196, 0], ["C", 6.495, 0.75]
], [[1, 2, 1], [2, 3, 1], [2, 4, 1], [4, 5, 1], [5, 6, 1, 1], [5, 7, 1], [7, 8, 1]]);

// (2E,4E)-hexa-2,4-dien-1-ol drawn trans twice, both double bonds written "either".
const hexadienolBothLost = v2000("Recognized hexadienol", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 2.598, 0], ["C", 3.897, 0.75], ["C", 5.196, 0], ["C", 6.495, 0.75], ["O", 7.794, 0]
], [[1, 2, 1], [2, 3, 2, 3], [3, 4, 1], [4, 5, 2, 3], [5, 6, 1], [6, 7, 1]]);

// 4-methylpentan-2-ol, CC(C)CC(O)C: a needless wedge at the isopropyl CH (C2), and the real
// possible stereocentre (C5) left unspecified, with no wedge at it.
const methylPentanolNeedlessWedge = v2000("Recognized 4-methylpentan-2-ol", [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 1.299, 2.25], ["C", 2.598, 0], ["C", 3.897, 0.75], ["O", 3.897, 2.25], ["C", 5.196, 0]
], [[2, 1, 1, 1], [2, 3, 1], [2, 4, 1], [4, 5, 1], [5, 6, 1], [5, 7, 1]]);
const methylPentanolRaw: Pick<Recognized, "atoms" | "bonds"> = {
  atoms: rawAtoms(["C", "C", "C", "C", "C", "O", "C"]),
  bonds: [wedge(1, 0), ...singleBonds([[1, 2], [1, 3], [3, 4], [4, 5], [4, 6]])]
};

// A phenyl ring with a condensed "CH=CHCH3" label, expanded by the sidecar: ring atoms 1-6 as drawn,
// then the label's atoms C7=C8-C9, placed by the expansion (trans, by chance), the double bond
// written "either" because the SMILES has no E/Z.
const propenylBenzeneExpanded = v2000("Recognized propenylbenzene", [
  ["C", 0, 0], ["C", 1.299, -0.75], ["C", 1.299, -2.25], ["C", 0, -3], ["C", -1.299, -2.25], ["C", -1.299, -0.75],
  ["C", 0, 1.5], ["C", 1.299, 2.25], ["C", 1.299, 3.75]
], [[1, 2, 2], [2, 3, 1], [3, 4, 2], [4, 5, 1], [5, 6, 2], [6, 1, 1], [1, 7, 1], [7, 8, 2, 3], [8, 9, 1]]);
const propenylBenzeneRaw: Pick<Recognized, "atoms" | "bonds"> = {
  atoms: [...rawAtoms(["C", "C", "C", "C", "C", "C"]), { index: 6, symbol: "[CH=CHCH3]", x: 0.5, y: 0.1, confidence: 0.9 }],
  bonds: [
    ...singleBonds([[1, 2], [3, 4], [5, 0], [0, 6]]),
    ...[[0, 1], [2, 3], [4, 5]].map(([begin, end]) => ({ begin: begin!, end: end!, bondType: "double", confidence: 0.95 }))
  ]
};

// (E)-but-2-en-1-ol as V3000, its double bond "either" (CFG=2), fields separated by extra blanks.
const crotylAlcoholEzLostV3000 = [
  "Recognized crotyl alcohol",
  "  MolScribe",
  "",
  "  0  0  0     0  0            999 V3000",
  "M  V30 BEGIN CTAB",
  "M  V30 COUNTS 5 4 0 0 0",
  "M  V30 BEGIN ATOM",
  "M  V30 1 C 0 0 0 0",
  "M  V30 2 C 1.299 0.75 0 0",
  "M  V30 3 C 2.598 0 0 0",
  "M  V30 4 C 3.897 0.75 0 0",
  "M  V30 5 O 5.196 0 0 0",
  "M  V30 END ATOM",
  "M  V30 BEGIN BOND",
  "M  V30 1 1 1 2",
  "M  V30  2  2  2  3   CFG=2",
  "M  V30 3 1 3 4",
  "M  V30 4 1 4 5",
  "M  V30 END BOND",
  "M  V30 END CTAB",
  "M  END"
].join("\n");

/** The check only reports: the structure to insert reads as the molfile it came from (canonical
 * SMILES, formal charge, radicals), and is the same as when no stereo could be read at all. */
async function expectInsertedUnchanged(result: Awaited<ReturnType<typeof prepare>>, outcome: Recognized) {
  const inserted = insertedMolecule(result);
  const unchecked = insertedMolecule(await prepareUnchecked(outcome));
  const before = await chemistry(outcome.molfile);
  expect(await chemistry(chemicalIdentityMolfile(inserted))).toEqual(before);
  expect(await chemistry(chemicalIdentityMolfile(unchecked))).toEqual(before);
  expect({ atoms: inserted.atoms, bonds: inserted.bonds }).toEqual({ atoms: unchecked.atoms, bonds: unchecked.bonds });
  return before;
}

const messageOf = (warnings: readonly RecognitionWarning[], code: string) =>
  warnings.find((warning) => warning.code === code)?.message;

describe("the stereo check compares configurations, atom by atom where it can", () => {
  it("names a stereocentre whose wedge ends on the same atom as another centre's wedge", async () => {
    const outcome = recognized(await rdkitSmiles(epoxideOneWedgeKept), epoxideOneWedgeKept, epoxideRaw);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.atom"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.atom")).toBe(
      "A stereo mark (wedge, hash or chirality) at atom 3 (C) could not be kept; check the stereochemistry."
    );
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before.smiles).toMatch(/^CCC1\(C\)O\[C@@?H\]1F$/);
  }, 60_000);

  it("warns when the SMILES reports a Z alkene and the structure to insert is E", async () => {
    const outcome = recognized("C/C=C\\CO", crotylAlcoholEzKept);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.ez")).toBe(
      "The recognized SMILES defines 1 E/Z (cis/trans) double bond and the structure to insert 1, with different geometry; " +
        "check the double-bond geometry."
    );
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before).toEqual({ smiles: "C/C=C/CO", charge: 0, radicals: 0 });
  }, 60_000);

  it("warns when the SMILES's stereocentre is on another carbon than the structure to insert's", async () => {
    const outcome = recognized("C[C@@H](O)CC(C)CC", methylHexanolWedgeAtC5);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.atom"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.atom")).toBe(
      "The recognized SMILES defines 1 stereocentre and the structure to insert 1, defined differently; check the stereochemistry."
    );
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before.smiles).toMatch(/@/);
    expect(before.smiles).not.toBe(await rdkitSmiles("C[C@@H](O)CC(C)CC"));
  }, 60_000);

  it("names every lost E/Z when the engine already warned about one of them", async () => {
    const engineMessage =
      "An E/Z (cis/trans) mark on a double bond next to an abbreviation could not be kept; check the double-bond geometry.";
    const outcome = recognized("CC=CC=CCO", hexadienolBothLost, {
      warnings: [{ code: "ez_dropped_at_abbreviation", message: engineMessage }]
    });

    const result = await prepare(outcome);

    const expected = {
      code: "recognition.stereo_dropped.ez",
      message: `${engineMessage} 2 E/Z (cis/trans) marks on double bonds (between atom 2 (C) and atom 3 (C); ` +
        "between atom 4 (C) and atom 5 (C)) could not be kept; check the double-bond geometry."
    };
    expect(result.warnings.filter((warning) => warning.code === expected.code)).toEqual([expected]);
    expect(result.proposedPatch?.warnings.filter((warning) => warning.code === expected.code)).toEqual([expected]);
    expect((await expectInsertedUnchanged(result, outcome)).smiles).toBe("CC=CC=CCO");
  }, 60_000);

  it("says nothing for a needless wedge at an atom that cannot be a stereocentre, beside a distant unspecified one", async () => {
    const outcome = recognized(await rdkitSmiles(methylPentanolNeedlessWedge), methylPentanolNeedlessWedge, methylPentanolRaw);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual([]);
    expect((await expectInsertedUnchanged(result, outcome)).smiles).toBe("CC(C)CC(C)O");
  }, 60_000);

  it("does not read E/Z from atoms an abbreviation expansion placed", async () => {
    const outcome = recognized("CC=Cc1ccccc1", propenylBenzeneExpanded, {
      ...propenylBenzeneRaw,
      warnings: [{ code: "abbreviation_expanded", message: "Abbreviations expanded into atoms: CH=CHCH3. Check they were read correctly." }]
    });

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual([]);
    expect((await expectInsertedUnchanged(result, outcome)).smiles).toBe("CC=Cc1ccccc1");
  }, 60_000);

  it("runs the check when a caller injects only a validator", async () => {
    const outcome = recognized("CC=CCO", crotylAlcoholEzLost);
    const validate = vi.fn(async () => ({ valid: true, errors: [], warnings: [] }));

    const prepared = await preparePluginStructureRecognition(outcome, image, createPhase4Document(), validate);

    if (prepared.status !== "recognized") throw new Error("expected a recognized result");
    expect(validate).toHaveBeenCalledOnce();
    expect(stereoCodes(prepared.result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    expect((await expectInsertedUnchanged(prepared.result, outcome)).smiles).toBe("CC=CCO");
  }, 60_000);

  it("reads a V3000 \"either\" mark written with extra blanks", async () => {
    expect(molfileWithoutEitherDoubleBonds(crotylAlcoholEzLostV3000)).toContain("M  V30  2  2  2  3\n");
    const outcome = recognized("CC=CCO", crotylAlcoholEzLostV3000);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.ez")).toContain("between atom 2 (C) and atom 3 (C)");
    expect((await expectInsertedUnchanged(result, outcome)).smiles).toBe("CC=CCO");
  }, 60_000);
});

/** MolScribe's raw atoms where the image shows a molfile's atoms: fractions of the image, y down (the
 * molfile's frame, y up, scaled and moved). */
const rawAtomsAt = (atoms: readonly Atom[]): Recognized["atoms"] =>
  atoms.map(([symbol, x, y], index) => ({ index, symbol, x: 0.1 + x / 10, y: 0.5 - y / 10, confidence: 0.95 }));
const hash = (begin: number, end: number): Recognized["bonds"][number] =>
  ({ begin, end, bondType: "dashed wedge", confidence: 0.9 });

// 2,3-dichlorobutane drawn with two wedges: C2→C3 and C3→Cl6. Atoms: C1, C2, C3, C4, Cl5 (on C2),
// Cl6 (on C3). The molfile kept only C3's wedge, so C2 lost its configuration while C3, the other
// end of C2's wedge, kept its own.
const dichlorobutaneAtoms: readonly Atom[] = [
  ["C", 0, 0], ["C", 1.299, 0.75], ["C", 2.598, 0], ["C", 3.897, 0.75], ["Cl", 1.299, 2.25], ["Cl", 2.598, -1.5]
];
const dichlorobutaneOneWedgeKept = v2000("Recognized 2,3-dichlorobutane", dichlorobutaneAtoms, [
  [1, 2, 1], [2, 3, 1], [3, 4, 1], [2, 5, 1], [3, 6, 1, 1]
]);
const dichlorobutaneBothKept = v2000("Recognized 2,3-dichlorobutane", dichlorobutaneAtoms, [
  [1, 2, 1], [2, 3, 1, 1], [3, 4, 1], [2, 5, 1], [3, 6, 1, 1]
]);
const dichlorobutaneRaw: Pick<Recognized, "atoms" | "bonds"> = {
  atoms: rawAtomsAt(dichlorobutaneAtoms),
  bonds: [...singleBonds([[0, 1], [2, 3], [1, 4]]), wedge(1, 2), wedge(2, 5)]
};

// Butan-2-ol: the image shows a solid wedge from C2 to C1, the molfile writes a hash there, so the
// structure to insert is the other enantiomer. Atoms: C1, C2 (the centre), O3, C4, C5.
const butanolAtoms: readonly Atom[] = [["C", 0, 0], ["C", 1.299, 0.75], ["O", 1.299, 2.25], ["C", 2.598, 0], ["C", 3.897, 0.75]];
const butanolHashed = v2000("Recognized butan-2-ol", butanolAtoms, [[2, 1, 1, 6], [2, 3, 1], [2, 4, 1], [4, 5, 1]]);
const butanolWedgeRaw = (mark: typeof wedge): Pick<Recognized, "atoms" | "bonds"> => ({
  atoms: rawAtomsAt(butanolAtoms),
  bonds: [mark(1, 0), ...singleBonds([[1, 2], [1, 3], [3, 4]])]
});

/** (E)-but-2-en-1-ol as V3000 with its double bond's "either" mark on a continuation line. */
const crotylAlcoholContinued = (eol: string) => crotylAlcoholEzLostV3000
  .replace("M  V30  2  2  2  3   CFG=2", "M  V30 2 2 2 3 -\nM  V30 CFG=2")
  .replace(/\n/g, eol);

describe("each wedge or hash MolScribe read is judged at the stereocentre it defines", () => {
  it("names a centre whose wedge was lost when the centre at the wedge's other end kept its own", async () => {
    const outcome = recognized(await rdkitSmiles(dichlorobutaneOneWedgeKept), dichlorobutaneOneWedgeKept, dichlorobutaneRaw);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.atom"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.atom")).toBe(
      "A stereo mark (wedge, hash or chirality) at atom 2 (C) could not be kept; check the stereochemistry."
    );
    expect(result.proposedPatch?.warnings).toContainEqual(
      result.warnings.find((warning) => warning.code === "recognition.stereo_dropped.atom")
    );
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    // The drawing has two defined centres, the proposal one: reported, never changed.
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before.charge).toBe(0);
    expect(before.radicals).toBe(0);
    expect(before.smiles.match(/@@?/g)).toHaveLength(1);
    expect((await rdkitSmiles(dichlorobutaneBothKept)).match(/@@?/g)).toHaveLength(2);
  }, 60_000);

  it("says nothing when both centres keep the configuration their wedges define", async () => {
    const outcome = recognized(await rdkitSmiles(dichlorobutaneBothKept), dichlorobutaneBothKept, dichlorobutaneRaw);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual([]);
    expect((await expectInsertedUnchanged(result, outcome)).smiles).toBe(await rdkitSmiles(dichlorobutaneBothKept));
  }, 60_000);

  it("warns when the image's wedge defines the other enantiomer from the one the molfile's hash gives", async () => {
    const outcome = recognized(await rdkitSmiles(butanolHashed), butanolHashed, butanolWedgeRaw(wedge));

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.atom"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.atom")).toBe(
      "The configuration at atom 2 (C) differs from the one the wedge or hash read in the image defines; " +
        "check the stereochemistry."
    );
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    // The structure to insert stays the molfile's enantiomer, which is not the one the image shows.
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before).toEqual({ smiles: await rdkitSmiles(butanolHashed), charge: 0, radicals: 0 });
    expect(before.smiles).not.toBe(await rdkitSmiles(butanolWedgeKept));
    expect(before.smiles.replace(/@/g, "")).toBe((await rdkitSmiles(butanolWedgeKept)).replace(/@/g, ""));
  }, 60_000);

  it("says nothing when the image's mark defines the configuration the structure to insert has", async () => {
    const hashed = await prepare(recognized(await rdkitSmiles(butanolHashed), butanolHashed, butanolWedgeRaw(hash)));
    const wedged = await prepare(recognized(await rdkitSmiles(butanolWedgeKept), butanolWedgeKept, butanolWedgeRaw(wedge)));

    expect(stereoCodes(hashed.warnings)).toEqual([]);
    expect(stereoCodes(wedged.warnings)).toEqual([]);
  }, 60_000);
});

describe("V3000 records written over continuation lines", () => {
  it.each([["LF", "\n"], ["CRLF", "\r\n"]])("reads an \"either\" mark on a continuation line (%s)", async (_label, eol) => {
    const molfile = crotylAlcoholContinued(eol);
    expect(molfile).toContain(`M  V30 2 2 2 3 -${eol}M  V30 CFG=2`);
    expect(molfileWithoutEitherDoubleBonds(molfile)).not.toMatch(/CFG=2/);
    const outcome = recognized("CC=CCO", molfile);

    const result = await prepare(outcome);

    expect(stereoCodes(result.warnings)).toEqual(["recognition.stereo_dropped.ez"]);
    expect(messageOf(result.warnings, "recognition.stereo_dropped.ez")).toContain("between atom 2 (C) and atom 3 (C)");
    const before = await expectInsertedUnchanged(result, outcome);
    expect(before).toEqual({ smiles: "CC=CCO", charge: 0, radicals: 0 });
  }, 60_000);
});
