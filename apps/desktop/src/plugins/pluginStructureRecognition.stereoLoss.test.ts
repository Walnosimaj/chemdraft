import type { MoleculeObject } from "@chemdraft/chem-core";
import { chemicalIdentityMolfile } from "@chemdraft/document-workflow-core";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import type { RecognitionWarning } from "@chemdraft/plugin-api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createPhase4Document } from "../documentWorkflow";
import { registerRdkitWasmLoader } from "../rdkitWasmLoader";
import { preparePluginStructureRecognition } from "./pluginStructureRecognition";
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

/** The same proposal built without the stereo check (an injected validator brings no inspector). */
async function prepareUnchecked(outcome: Recognized) {
  const prepared = await preparePluginStructureRecognition(outcome, image, createPhase4Document(), async () => ({
    valid: true, errors: [], warnings: []
  }));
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
    expect(warning?.message).toBe("A stereo mark (wedge, hash or chirality) could not be kept; check the stereochemistry.");
    expect(result.proposedPatch?.warnings).toContainEqual(warning);
    expect(codes(result.warnings)).toEqual(["recognition.abbreviation_expanded", "recognition.stereo_dropped.atom"]);
    expect(result.proposedPatch?.requiresUserApproval).toBe(true);
    const before = await chemistry(twoLabelCentre);
    const after = await chemistry(chemicalIdentityMolfile(insertedMolecule(result)));
    expect(after).toEqual(before);
    expect(after.smiles).not.toContain("@");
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

  it("keeps the engine's own dropped-E/Z warning instead of repeating the code", async () => {
    const engineMessage =
      "An E/Z (cis/trans) mark on a double bond next to an abbreviation could not be kept; check the double-bond geometry.";
    const result = await prepare(recognized("CC=CCO", crotylAlcoholEzLost, {
      warnings: [{ code: "ez_dropped_at_abbreviation", message: engineMessage }]
    }));

    expect(result.warnings.filter((warning) => warning.code === "recognition.stereo_dropped.ez")).toEqual([
      { code: "recognition.stereo_dropped.ez", message: engineMessage }
    ]);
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
