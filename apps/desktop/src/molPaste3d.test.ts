import { beforeAll, describe, expect, it, vi } from "vitest";
import { assertMolfilePasteCounts, inspectClipboardPayload, parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import { serializeDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { chemicalIdentitySource, molfileAtomMapNumbers, molfileHasDepth } from "@chemdraft/document-workflow-core";
import * as rdkitAdapter from "@chemdraft/rdkit-adapter";
import { compositionFromRdkitJson, ensureRdkit, type RdkitMinimalModule } from "@chemdraft/rdkit-adapter";
import {
  copyAsMolfileForExport, createPhase4Document, getSelectedMolecule, normalizeCommittedDocument,
  openNativeDocument
} from "./documentWorkflow";
import { applyClipboardPastePayload, releaseReaderRun } from "./testSupport/molPasteUnderTest";
import { loadRdkitWithAppLoader } from "./plugins/rdkitAppLoader";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", async importOriginal => {
  const original = await importOriginal<typeof import("./plugins/rdkitAppLoader")>();
  return { loadRdkitWithAppLoader: vi.fn(original.loadRdkitWithAppLoader) };
});

type AtomRow = [x: number, y: number, z: number, element: string];
type BondRow = [from: number, to: number, order: number, stereo: number];
const depthAtoms: AtomRow[] = [
  [0, 0, 0, "C"], [1, 0, 0, "F"], [-0.5, 0.866, 0, "Cl"], [-0.5, -0.866, 0, "Br"], [0.3, 0.25, 1, "I"]
];
const depthBonds: BondRow[] = [[1, 2, 1, 0], [1, 3, 1, 0], [1, 4, 1, 0], [1, 5, 1, 0]];
const coordinate = (value: number) => value.toFixed(4).padStart(10);
const column = (value: number) => String(value).padStart(3);
const atomLine = ([x, y, z, element]: AtomRow) =>
  `${coordinate(x)}${coordinate(y)}${coordinate(z)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;
const bondLine = (bond: BondRow) => `${bond.map(column).join("")}  0  0  0`;
function v2000(name: string, atoms: AtomRow[], bonds: BondRow[], properties: string[] = []): string {
  return [
    name, `  ChemDraft         ${name === "Depth" ? "2D" : "3D"}`, "",
    `${column(atoms.length)}${column(bonds.length)}  0  0  0  0  0  0  0  0999 V2000`,
    ...atoms.map(atomLine), ...bonds.map(bondLine), ...properties, "M  END", ""
  ].join("\n");
}
const depth = v2000("Depth", depthAtoms, depthBonds);
const mirror = v2000("Mirror", [...depthAtoms.slice(0, 4), [0.3, 0.25, -1, "I"]], depthBonds);
const deuterated = v2000("Explicit deuterium", depthAtoms.map(([x, y, z, element]) =>
  [x, y, z, element === "F" ? "D" : element]), depthBonds);
const carbonChain = v2000("No stereocenters", [[0, 0, 0, "C"], [1.5, 0, 0, "C"], [2.2, 1.28, 0, "C"], [3.2, 1.5, 1.1, "C"]],
  [[1, 2, 1, 0], [2, 3, 1, 0], [3, 4, 1, 0]]);
const agree = v2000("Agree", depthAtoms, [...depthBonds.slice(0, 3), [1, 5, 1, 1]]);
const disagree = v2000("Disagree", depthAtoms, [...depthBonds.slice(0, 3), [1, 5, 1, 6]]);
const alkene = v2000("E alkene", [[-1.45, 0, 1.1, "F"], [-0.75, 0, 0, "C"], [0.75, 0, 0, "C"], [1.45, 0, -1.1, "F"]],
  [[1, 2, 1, 0], [2, 3, 2, 0], [3, 4, 1, 0]]);
const fragments = v2000("Two fragments", [...depthAtoms, [4, 0, 0, "C"], [5.5, 0, 0, "N"]],
  [...depthBonds, [6, 7, 1, 0]], ["M  CHG  1   7   1"]);
const secondConflict = v2000("Second conflict", [...depthAtoms, ...depthAtoms],
  [...depthBonds, [6, 7, 1, 0], [6, 8, 1, 0], [6, 9, 1, 0], [6, 10, 1, 6]]);
function v3000Block(name: string, atoms: AtomRow[], bonds: BondRow[], groups: string[] = []): string {
  return [
    name, "  ChemDraft         3D", "", "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB", `M  V30 COUNTS ${atoms.length} ${bonds.length} ${groups.length} 0 0`, "M  V30 BEGIN ATOM",
    ...atoms.map(([x, y, z, element], i) => `M  V30 ${i + 1} ${element} ${x} ${y} ${z} 0`),
    "M  V30 END ATOM", "M  V30 BEGIN BOND",
    ...bonds.map(([from, to, order, stereo], i) => `M  V30 ${i + 1} ${order} ${from} ${to}${stereo ? ` CFG=${stereo}` : ""}`),
    "M  V30 END BOND",
    ...(groups.length ? ["M  V30 BEGIN SGROUP", ...groups.map(group => `M  V30 ${group}`), "M  V30 END SGROUP"] : []),
    "M  V30 END CTAB", "M  END", ""
  ].join("\n");
}
const v3000 = v3000Block("V3000", depthAtoms, depthBonds);
const withDepthSpread = (first: number, last: number) =>
  v3000Block("Small depth spread", [[0, 0, first, "C"], [1.5, 0, last, "O"]], [[1, 2, 1, 0]]);
const alleneAtoms: AtomRow[] = [[-2, 1, 0, "C"], [-1, 0, 0, "C"], [0, 0, 0, "C"], [1, 0, 0, "C"], [2, 0, 1, "C"]];
const alleneBonds: BondRow[] = [[1, 2, 1, 0], [2, 3, 2, 0], [3, 4, 2, 0], [4, 5, 1, 0]];
const allene = v2000("Allene", alleneAtoms, alleneBonds);
const alleneMirror = v2000("Allene mirror", alleneAtoms.map(([x, y, z, element]) => [x, y, -z, element]), alleneBonds);
const achiralAllene = v2000("Achiral allene", alleneAtoms.slice(1), [[1, 2, 2, 0], [2, 3, 2, 0], [3, 4, 1, 0]]);
const symmetricAllene = v2000("Equivalent methyl ligands", [...alleneAtoms, [-2, -1, 0, "C"]],
  [...alleneBonds, [2, 6, 1, 0]]);
const longCumulene = v2000("Long cumulene", [...alleneAtoms.slice(0, 4), [2, 0, 0, "C"], [3, 0, 0, "C"], [4, 0, 1, "C"]],
  [...alleneBonds.slice(0, 3), [4, 5, 2, 0], [5, 6, 2, 0], [6, 7, 1, 0]]);
const geometricCumulene = v2000("Geometric cumulene", [...alleneAtoms.slice(0, 4), [2, 0, 0, "C"], [3, 1, 0.5, "C"]],
  [...alleneBonds.slice(0, 3), [4, 5, 2, 0], [5, 6, 1, 0]]);

function benzeneBlock(substituted: boolean, alternate: boolean, reverse: boolean): string {
  const atoms: AtomRow[] = Array.from({ length: 6 }, (_, index) => {
    const angle = index * Math.PI / 3;
    return [1.4 * Math.cos(angle), Math.sin(angle), 0.5 * Math.sin(angle), "C"];
  });
  const bonds: BondRow[] = atoms.map((_, index) => [index + 1, (index + 1) % 6 + 1, (index + Number(alternate)) % 2 + 1, 0]);
  if (substituted) {
    atoms.push([2.9, 0, 0, "C"]);
    bonds.push([1, 7, 1, 0]);
  }
  const name = substituted ? "Toluene" : "Benzene";
  if (!reverse) return v2000(name, atoms, bonds);
  return v2000(name, atoms.reverse(), bonds.reverse().map(([from, to, order, stereo]) =>
    [atoms.length + 1 - from, atoms.length + 1 - to, order, stereo]));
}
const naphthalene = v2000("Naphthalene",
  [[0, 0, 0, "C"], [1, -0.5, -0.25, "C"], [1, -1.5, -0.75, "C"], [0, -2, -1, "C"],
    [-1, -1.5, -0.75, "C"], [-1, -0.5, -0.25, "C"], [-1, 0.5, 0.25, "C"], [-1, 1.5, 0.75, "C"],
    [0, 2, 1, "C"], [1, 1.5, 0.75, "C"]],
  [[1, 2, 1, 0], [2, 3, 2, 0], [3, 4, 1, 0], [4, 5, 2, 0], [5, 6, 1, 0], [6, 1, 2, 0],
    [1, 10, 1, 0], [10, 9, 2, 0], [9, 8, 1, 0], [8, 7, 2, 0], [7, 6, 1, 0]]);
const source3d = (block: string) => block.replace(/^.*\n.*\n/, "ChemDraft MOL paste\n  ChemDraft         3D\n");
const point = { x: 300, y: 250 };
const depthSmiles = "F[C@@](Cl)(Br)I";
const mirrorSmiles = "F[C@](Cl)(Br)I";
const waiting = "3D MOL paste is waiting for the chemistry engine to load. Paste again in a moment.";
const loadFailed = "3D MOL paste refused: the chemistry engine could not load. Paste again to retry.";
const mismatch = "3D MOL paste refused: the drawing does not match the source chemistry or stereochemistry.";
const axialRefusal = "3D MOL paste refused: allene (axial) stereo cannot be verified in a flat drawing.";

let rdkit: RdkitMinimalModule;
beforeAll(() => installDomRdkitLoader());

function paste(text: string, document = createPhase4Document()) {
  const payload = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
  expect(payload.kind).toBe("molfile");
  return applyClipboardPastePayload(document, payload, point);
}

// RXN text whose `$MOL` blocks go through the same reader as a standalone MOL paste.
const flatBlock = v2000("Flat", [[0, 0, 0, "C"], [1.5, 0, 0, "O"]], [[1, 2, 1, 0]]);
const rxnPositions = ["reactant 1", "product 1", "agent 1"] as const;
function rxnText(blocks: readonly string[], counts = "  1  1"): string {
  return ["$RXN", "", "  ChemDraft", "", counts, ...blocks.flatMap(block => ["$MOL", block])].join("\n");
}
function pasteRxn(text: string, document = createPhase4Document()) {
  const payload = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
  expect(payload.kind).toBe("rxnfile");
  return applyClipboardPastePayload(document, payload, point);
}
const moleculesOf = (document: ReturnType<typeof createPhase4Document>) =>
  document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");

function identity(text: string) {
  const mol = rdkit.get_mol(text, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error("RDKit could not read the fixture.");
  try {
    const { formula, formalCharge, atomCount, bondCount } = compositionFromRdkitJson(JSON.parse(mol.get_json!()));
    return { smiles: mol.get_smiles!(), formula, formalCharge, atomCount, bondCount };
  } finally { mol.delete(); }
}

function refuse(text: string, status: string, document = createPhase4Document()) {
  const result = paste(text, document);
  expect(result.status).toBe(status);
  expect(result.warnings).toContainEqual(expect.objectContaining({ message: status }));
  // MainWindow records an undo entry only for a changed document.
  expect(result.document).toBe(document);
  expect(result.document.selection).toBe(document.selection);
  expect(result.selectedObjectId).toBeUndefined();
}

it("pastes equal and one-unit z spreads through the planar path with the engine cold", () => {
  const planar = (lastZ: number) => v2000("Agree",
    depthAtoms.map(([x, y, , element], index) => [x, y, index === 4 ? lastZ : 2, element]),
    [...depthBonds.slice(0, 3), [1, 5, 1, 1]]);
  for (const lastZ of [2, 2.0001]) {
    const text = planar(lastZ);
    expect(molfileHasDepth(parseMolfileGraph(text, { includeZ: true }).atoms)).toBe(false);
    const result = paste(text);
    expect(result.status).toBe("Pasted editable MOL V2000 structure");
    const molecule = getSelectedMolecule(result.document)!;
    expect(molecule.structure).toBe(text);
    expect(molecule.bonds[3]?.display?.bondStyle).toBe("wedge");
  }
  expect(molfileHasDepth(parseMolfileGraph(planar(2.0002), { includeZ: true }).atoms)).toBe(true);
  // Flat RXN blocks keep the flat reader: no engine, wedges kept as drawn.
  const rxn = pasteRxn(rxnText([planar(2), planar(2.0001)]));
  expect(rxn.status).toBe("Pasted 2 editable RXN molecule blocks");
  const rxnMolecules = moleculesOf(rxn.document);
  expect(rxnMolecules).toHaveLength(2);
  for (const molecule of rxnMolecules) expect(molecule.bonds[3]?.display?.bondStyle).toBe("wedge");
  expect(loadRdkitWithAppLoader).not.toHaveBeenCalled();
});

it.each([
  ["V2000 blank z", v2000("Blank z", [[0, 0, 2, "C"], [1.5, 0, 2, "O"]], [[1, 2, 1, 0]])
    .replace(coordinate(2) + " O", " ".repeat(10) + " O"), "V2000"],
  ["V3000 tolerance boundary", withDepthSpread(2, 2.0001), "V3000"]
])("pastes %s through the legacy flat reader while the engine is cold", (_name, text, version) => {
  const result = paste(text);
  expect(result.status).toBe(`Pasted editable MOL ${version} structure`);
  const molecule = getSelectedMolecule(result.document)!;
  expect(molecule.structure).toBe(text);
  expect(molecule.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
  expect(molecule.bonds).toHaveLength(1);
  expect(loadRdkitWithAppLoader).not.toHaveBeenCalled();
});

// Round 7: base 0b0a70dfd pasted a short flat row that ends before its aamap field as an unmapped
// atom; refusing it as an invalid map was a regression.
it.each(["2 O 1.5 0", "2 O 1.5 0 0"])("pastes a flat V3000 row without an aamap field as unmapped oxygen: %s", row => {
  const text = withDepthSpread(2, 2).replace("2 O 1.5 0 2 0", row);
  const result = paste(text);
  expect(result.status).toBe("Pasted editable MOL V3000 structure");
  expect(getSelectedMolecule(result.document)?.atoms.map(atom => [atom.element, atom.formalCharge])).toEqual([["C", 0], ["O", 0]]);
  expect(molfileAtomMapNumbers(text)).toEqual([]);
  expect(loadRdkitWithAppLoader).not.toHaveBeenCalled();
});

const oxygenRow = atomLine([1.5, 0, 2, "O"]);
const replaceOxygenRow = (row: string) =>
  v2000("Blank z", [[0, 0, 2, "C"], [1.5, 0, 2, "O"]], [[1, 2, 1, 0]]).replace(oxygenRow, row);

it("pastes oxygen from a loose atom row with only x and y", () => {
  const result = paste(replaceOxygenRow("1.5 0 O"));
  expect(result.status).toBe("Pasted editable MOL V2000 structure");
});

it("pastes oxygen from a loose atom row with only x and y (release reader gap): the second atom is oxygen", { fails: releaseReaderRun }, () => {
  const result = paste(replaceOxygenRow("1.5 0 O"));
  expect(getSelectedMolecule(result.document)?.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
});

it.each(["1.5 0", "1.5 0 2", "1.5 0 2 0 0", oxygenRow.slice(0, 31) + "   " + oxygenRow.slice(34)])(
  "refuses a missing atom label and identifies the affected atom", { fails: releaseReaderRun }, row => {
    const document = createPhase4Document();
    const result = paste(replaceOxygenRow(row), document);
    expect(result.status).toContain("V2000 atom 2 has an unreadable atom label");
    expect(result.document).toBe(document);
  }
);

const blankDepthMappedRow = oxygenRow.slice(0, 20) + " ".repeat(10) + oxygenRow.slice(30, 60) + "  7" + oxygenRow.slice(63);

it("reports the oxygen map in a flat V2000 paste with a blank depth column", () => {
  const result = paste(replaceOxygenRow(blankDepthMappedRow));
  expect(getSelectedMolecule(result.document)?.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
});

it("reports the oxygen map in a flat V2000 paste with a blank depth column (release reader gap): the map notice", { fails: releaseReaderRun }, () => {
  const result = paste(replaceOxygenRow(blankDepthMappedRow));
  expect(result.status).toContain("atom-map numbers are not kept yet");
});

it.each([
  ["V2000", ["1 0 V2000", "    0.0000".repeat(3) + "\tO    " + "  3  0" + " ".repeat(18) + "  7  0  0", "M  END"], 1],
  ["V3000", ["0 0", "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM",
    "M  V30 1 O 0 0 0 7", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"], 0]
] as const)("keeps the oxygen charge and reports map 7 in headerless %s", (version, lines, formalCharge) => {
  const text = lines.join("\n");
  const result = paste(text);
  expect(result.status).toContain(`Pasted editable MOL ${version} structure; atom-map numbers are not kept yet`);
  const molecule = getSelectedMolecule(result.document)!;
  expect(molecule.atoms).toMatchObject([{ element: "O", formalCharge }]);
  expect(molecule.atoms[0]?.isotope).toBeUndefined();
  expect(molfileAtomMapNumbers(text)).toEqual([7]);
});

const flatV3000 = withDepthSpread(0, 0);
it.each([
  [replaceOxygenRow(oxygenRow.slice(0, 60) + "  x" + oxygenRow.slice(63)), "V2000 atom 2 has an invalid atom-map number"],
  [replaceOxygenRow("1.5 0 0 O 1e0 0"), "V2000 atom 2 has an invalid mass difference"],
  ...[
    ["2 O 1.5 0 0 1x", "invalid atom-map number"],
    ["2 O 1.5 0 0 0 AAMAP = 7x", "invalid AAMAP field"],
    ["2 O 1.5 0 0 0 MASS=", "invalid MASS field"],
    ["2 O 1.5 0 0 0 CHG = bad", "invalid CHG field"],
    ["2 0 1.5 0 0 0", "unreadable atom label"]
  ].map(([row, reason]) => [flatV3000.replace("2 O 1.5 0 0 0", row!), reason!])
])("refuses unreadable atom chemistry before changing the document", { fails: releaseReaderRun }, (text, reason) => {
  const document = createPhase4Document();
  const result = paste(text!, document);
  expect(result.document).toBe(document);
  expect(result.status).toContain("atom 2");
  expect(result.status).toContain(reason);
});

const paddedOxygenText = flatV3000.replace("2 O 1.5 0 0 0", '2 " O " 1.5 0 0 7 CHG = -1 MASS = 18');

it("reads charge and mass with spaced equals signs and the map after a padded quoted label", () => {
  const result = paste(paddedOxygenText);
  expect(getSelectedMolecule(result.document)?.atoms[1]).toMatchObject({ element: "O" });
});

it("reads charge and mass with spaced equals signs and the map after a padded quoted label (release reader gap): the charge, isotope and map", { fails: releaseReaderRun }, () => {
  const text = paddedOxygenText;
  const result = paste(text);
  expect(getSelectedMolecule(result.document)?.atoms[1]).toMatchObject({ element: "O", formalCharge: -1, isotope: 18 });
  expect(molfileAtomMapNumbers(text)).toEqual([7]);
  expect(result.status).toContain("atom-map numbers");
});

it("checks the source counts even when a different reader supplied the graph", () => {
  const v2 = v2000("Test", [[0, 0, 0, "C"]], []);
  expect(() => assertMolfilePasteCounts(v2, parseMolfileGraph(flatV3000)))
    .toThrow(/declares 1 atom and 0 bonds.*produced 2 atoms and 1 bond/);
  expect(() => assertMolfilePasteCounts(flatV3000, parseMolfileGraph(v2)))
    .toThrow(/declares 2 atoms and 1 bond.*produced 1 atom and 0 bonds/);
});

it("reads a continued V3000 COUNTS declaration", () => {
  const result = paste(flatV3000.replace("M  V30 COUNTS", "M  V30 COU-\nM  V30 NTS"));
  expect(result.status).toBe("Pasted editable MOL V3000 structure");
});

it.each([
  ["COUNTS 2 1", "COUNTS 3 1", /declares 3 atoms and 1 bond.*produced 2 atoms and 1 bond/],
  ["COUNTS 2 1", "COUNTS 2 0", /declares 2 atoms and 0 bonds.*produced 2 atoms and 1 bond/]
])("refuses a V3000 counts mismatch", { fails: releaseReaderRun }, (from, to, reason) => {
  const document = createPhase4Document();
  const result = paste(flatV3000.replace(from, to), document);
  expect(result.document).toBe(document);
  expect(result.status).toMatch(reason);
});

it("names the unreadable atom and the declared and parsed counts", { fails: releaseReaderRun }, () => {
  const text = flatV3000.replace("COUNTS 2 1", "COUNTS 4 1").replace("M  V30 END ATOM", 'M  V30 10 " " 2 1 0 0\nM  V30 END ATOM');
  const document = createPhase4Document();
  const result = paste(text, document);
  expect(result.document).toBe(document);
  expect(result.status).toMatch(/declares 4 atoms and 1 bond.*produced 2 atoms and 1 bond.*atom 10.*blank/);
});

const rxnPayload = (counts: string, blocks: string[]) => inspectClipboardPayload({
  types: ["text/plain"], textItems: [{ type: "text/plain", text:
    ["$RXN", "title", "program", "", counts, ...blocks.flatMap(block => ["$MOL", block])].join("\r\n") }]
});

it("accepts an RXN with all three declared roles present", () => {
  const payload = rxnPayload("  1  1  1", [flatV3000, flatV3000, flatV3000]);
  const result = applyClipboardPastePayload(createPhase4Document(), payload, point);
  expect(result.status).toBe("Pasted 3 editable RXN molecule blocks");
  expect(result.document.pages[0]?.objects.filter(object => object.type === "molecule")).toHaveLength(3);
});

const incompleteRxn: [counts: string, blocks: string[], reason: RegExp][] = [
  ["  1  1  1", [flatV3000, flatV3000], /agent 1 is missing.*declares 1.*0 were found/],
  ["  1100", [flatV3000, flatV3000], /product 2 is missing.*declares 100.*1 were found/],
  ["1 1", ["junk\nM  END", flatV3000], /reactant 1 could not be read.*only 1 of the 2 molecules/],
  ["1 1", [flatV3000.replace("M  END", ""), flatV3000], /reactant 1 is unterminated/],
  ["1 0", [], /reactant 1 is missing.*declares 1.*0 were found/],
  ["1 0", [flatV3000, flatV3000], /block 2 starts after the 1 molecule blocks declared/],
  ["1 0", [flatV3000, "junk\nM  END"], /block 2 starts after the 1 molecule blocks declared/],
  ["1 1", [flatV3000, flatV3000.replace("COUNTS 2 1", "COUNTS 2 3")],
    /product 1.*declares 2 atoms and 3 bonds.*produced 2 atoms and 1 bond/]
];
// The release reader already leaves the document alone for the RXN with no blocks, but pastes the others.
const noBlockRxn = incompleteRxn.filter(([, blocks]) => blocks.length === 0);
const pasteIncompleteRxn = (counts: string, blocks: string[]) => {
  const document = createPhase4Document();
  return { document, result: applyClipboardPastePayload(document, rxnPayload(counts, blocks), point) };
};

it.each(noBlockRxn)("refuses the whole RXN when a block or its contents are missing or extra", (counts, blocks) => {
  const { document, result } = pasteIncompleteRxn(counts, blocks);
  expect(result.document).toBe(document);
  expect(result.selectedObjectId).toBeUndefined();
});

it.each(noBlockRxn)("refuses the whole RXN when a block or its contents are missing or extra (release reader gap): the refusal names the missing block", { fails: releaseReaderRun }, (counts, blocks, reason) => {
  const { result } = pasteIncompleteRxn(counts, blocks);
  expect(result.status).toMatch(reason);
});

it.each(incompleteRxn.filter(([, blocks]) => blocks.length > 0))("refuses the whole RXN when a block or its contents are missing or extra", { fails: releaseReaderRun }, (counts, blocks, reason) => {
  const { document, result } = pasteIncompleteRxn(counts, blocks);
  expect(result.document).toBe(document);
  expect(result.selectedObjectId).toBeUndefined();
  expect(result.status).toMatch(reason);
});

const preflightCounts = [
  [v3000.replace("COUNTS 5 4", "COUNTS 5 5"), /declares 5 atoms and 5 bonds.*contains 5 atoms and 4 bonds/],
  [depth.replace("\n  5  4 ", "\n  6  4 "), /declares 6 atoms and 4 bonds.*contains 5 atoms and 4 bonds/]
] as const;

it.each(preflightCounts)("includes the source and observed counts in a 3D preflight refusal", (block) => {
  const document = createPhase4Document();
  const result = paste(block, document);
  expect(result.document).toBe(document);
});

it.each(preflightCounts)("includes the source and observed counts in a 3D preflight refusal (release reader gap): the counts in the warning", { fails: releaseReaderRun }, (block, counts) => {
  const result = paste(block);
  expect(result.warnings.map(warning => warning.message).join(" ")).toMatch(counts);
});

it("identifies the atom when a loose row has an unreadable depth before the label", { fails: releaseReaderRun }, () => {
  const document = createPhase4Document();
  const result = paste(replaceOxygenRow("1.5 0 bad O"), document);
  expect(result.status).toContain("V2000 atom 2 has invalid coordinates");
  expect(result.document).toBe(document);
});

// The loader state lives in documentWorkflow, and earlier rows in this file can already have started the
// shared loader. These two tests run against a fresh copy of documentWorkflow, so its loader is cold.
async function coldEngine() {
  vi.resetModules();
  const { loadRdkitWithAppLoader: load } = await import("./plugins/rdkitAppLoader");
  const { applyClipboardPastePayload: pasteCold } = await import("./testSupport/molPasteUnderTest");
  const pasteText = (kind: "molfile" | "rxnfile", text: string, document = createPhase4Document()) => {
    const payload = inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
    expect(payload.kind).toBe(kind);
    return pasteCold(document, payload, point);
  };
  let rejectLoad!: (error: Error) => void;
  const stalled = new Promise<never>((_resolve, reject) => { rejectLoad = reject; });
  const loadMock = vi.mocked(load);
  // Vitest keeps the mock across a module reset, so count only this test's calls.
  loadMock.mockClear();
  loadMock.mockImplementationOnce(() => stalled);
  const settle = async () => {
    rejectLoad(new Error("WASM unavailable"));
    await stalled.catch(() => {});
    // Let the app finish its failure handler before the next paste starts the retry.
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  // A one-shot implementation a test never consumed would otherwise reach the next user of the shared mock;
  // mockReset returns it to the implementation given to vi.fn in the factory above.
  const restore = () => { loadMock.mockReset(); };
  return { pasteText, loadMock, settle, restore };
}

it("leaves the document alone during startup and retries a failed load on the next paste", async () => {
  const { pasteText, loadMock, settle, restore } = await coldEngine();
  try {
    const document = pasteText("molfile", agree.replace(coordinate(1) + " I", coordinate(0) + " I")).document;
    expect(document.selection.objectIds).toHaveLength(1);
    const refuseCold = (status: string) => {
      const result = pasteText("molfile", depth, document);
      expect(result.status).toBe(status);
      expect(result.warnings).toContainEqual(expect.objectContaining({ message: status }));
      expect(result.document).toBe(document);
      expect(result.document.selection).toBe(document.selection);
      expect(result.selectedObjectId).toBeUndefined();
    };
    try {
      refuseCold(waiting);
      refuseCold(waiting);
      expect(loadMock).toHaveBeenCalledTimes(1);
    } finally {
      await settle();
    }
    loadMock.mockResolvedValueOnce(rdkitAdapter);
    refuseCold(loadFailed);
    expect(loadMock).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(pasteText("molfile", depth, document).status).toBe("Pasted editable MOL V2000 structure"));
    expect(document.selection.objectIds).toHaveLength(1);
    expect(loadMock).toHaveBeenCalledTimes(2);
  } finally {
    restore();
  }
});

it("leaves the document alone during startup and retries a failed load on the next paste (release reader gap): RXN waits for the engine", { fails: releaseReaderRun }, async () => {
  const { pasteText, loadMock, settle, restore } = await coldEngine();
  try {
    const document = pasteText("molfile", agree.replace(coordinate(1) + " I", coordinate(0) + " I")).document;
    try {
      // A 3D block inside RXN text waits for the same engine, naming the block; nothing is inserted.
      const rxnWaiting = pasteText("rxnfile", rxnText([flatBlock, depth]), document);
      const rxnWaitingStatus =
        "RXN paste is waiting for the chemistry engine to load to check product 1, a 3D MOL block. Paste again in a moment.";
      expect(rxnWaiting.status).toBe(rxnWaitingStatus);
      expect(rxnWaiting.warnings).toContainEqual({ code: "clipboard.rxn_3d_paste", message: rxnWaitingStatus });
      expect(rxnWaiting.document).toBe(document);
      expect(rxnWaiting.selectedObjectId).toBeUndefined();
      expect(loadMock).toHaveBeenCalledTimes(1);
    } finally {
      await settle();
    }
  } finally {
    restore();
  }
});

interface AcceptedFixture {
  name: string;
  block: string;
  reference: string;
  smiles: string;
  wedge?: boolean;
  formula?: string;
  charge?: number;
  atoms?: number;
  bonds?: number;
  version?: "v2000" | "v3000";
}

const accepted: AcceptedFixture[] = [
  { name: "Depth", block: depth, reference: depth, smiles: depthSmiles, wedge: true },
  { name: "V2000 CRLF", block: depth.replaceAll("\n", "\r\n"), reference: depth, smiles: depthSmiles, wedge: true },
  { name: "Mirror", block: mirror, reference: mirror, smiles: mirrorSmiles, wedge: true },
  { name: "explicit deuterium", block: deuterated, reference: deuterated, smiles: "[2H][C@@](Cl)(Br)I", formula: "CDBrClI", wedge: true },
  { name: "Agree", block: agree, reference: agree, smiles: depthSmiles, wedge: true },
  { name: "No stereocenters", block: carbonChain, reference: carbonChain, smiles: "CCCC", formula: "C4H10", atoms: 4, bonds: 3 },
  { name: "Wedge on a non-stereocentre", block: carbonChain.replace(bondLine([1, 2, 1, 0]), bondLine([1, 2, 1, 1])),
    reference: carbonChain, smiles: "CCCC", formula: "C4H10", atoms: 4, bonds: 3 },
  { name: "Achiral allene", block: achiralAllene, reference: achiralAllene, smiles: "C=C=CC", formula: "C4H6", atoms: 4, bonds: 3 },
  { name: "Allene with two equivalent methyl ligands", block: symmetricAllene, reference: symmetricAllene,
    smiles: "CC(C)=C=CC", formula: "C6H10", atoms: 6, bonds: 5 },
  { name: "E alkene", block: alkene, reference: alkene, smiles: "F/C=C/F", formula: "C2H2F2", atoms: 4, bonds: 3 },
  { name: "V3000 LF", block: v3000, reference: v3000, smiles: depthSmiles, wedge: true, version: "v3000" },
  { name: "V3000 CRLF", block: v3000.replaceAll("\n", "\r\n"), reference: v3000, smiles: depthSmiles, wedge: true, version: "v3000" },
  { name: "headerless Depth", block: depth.split("\n").slice(3).join("\n"), reference: depth, smiles: depthSmiles, wedge: true },
  { name: "leading-blank Depth", block: "\n" + depth, reference: depth, smiles: depthSmiles, wedge: true },
  { name: "Two fragments", block: fragments, reference: fragments, smiles: depthSmiles + ".C[NH3+]",
    formula: "C2H6BrClFIN", charge: 1, atoms: 7, bonds: 5, wedge: true },
  ...[0.00014, 0.0002].map((z): AcceptedFixture => {
    const block = withDepthSpread(0, z);
    return { name: `V3000 spread ${z}`, block, reference: block, smiles: "CO", formula: "CH4O",
      atoms: 2, bonds: 1, version: "v3000" };
  }),
  ...[false, true].flatMap(substituted => [false, true].flatMap(alternate => [false, true].map((reverse): AcceptedFixture => {
    const block = benzeneBlock(substituted, alternate, reverse);
    return { name: `${substituted ? "Toluene" : "Benzene"}, Kekulé form ${Number(alternate) + 1}, reversed order ${reverse}`,
      block, reference: block, smiles: substituted ? "Cc1ccccc1" : "c1ccccc1", formula: substituted ? "C7H8" : "C6H6",
      atoms: substituted ? 7 : 6, bonds: substituted ? 7 : 6 };
  }))),
  { name: "Naphthalene", block: naphthalene, reference: naphthalene, smiles: "c1ccc2ccccc2c1",
    formula: "C10H8", atoms: 10, bonds: 11 }
];

describe("with RDKit available", () => {
  beforeAll(async () => {
    rdkit = await ensureRdkit();
    await vi.waitFor(() => expect(paste(depth).status).toBe("Pasted editable MOL V2000 structure"));
  });

  it.each(accepted)("preserves $name as an editable, verified 2D molecule", ({
    block, reference, smiles, wedge = false, formula = "CBrClFI", charge = 0, atoms = 5, bonds = 4, version = "v2000"
  }) => {
    const expected = { smiles: identity(smiles).smiles, formula, formalCharge: charge, atomCount: atoms, bondCount: bonds };
    expect(identity(source3d(reference))).toEqual(expected);
    const result = paste(block);
    expect(result.status).toBe(`Pasted editable MOL ${version.toUpperCase()} structure`);
    const molecule = getSelectedMolecule(normalizeCommittedDocument(result.document));
    expect(molecule).toBeDefined();
    const wedges = molecule!.bonds.filter(bond => ["wedge", "hashed"].includes(bond.display?.bondStyle ?? ""));
    if (wedge) expect(wedges.some(bond => bond.fromAtomId === "atom_001")).toBe(true);
    else expect(wedges).toEqual([]);
    expect(molecule!.structureFormat).toBe(`molfile-${version}`);
    const warnings: string[] = [];
    expect(identity(chemicalIdentitySource(molecule!, warnings, version).molfile)).toEqual(expected);
    expect(warnings).toEqual([]);
    expect(identity(molecule!.structure)).toEqual(expected);
    const stored = parseMolfileGraph(molecule!.structure, { includeZ: true });
    expect(stored.atoms.every(atom => atom.z === 0)).toBe(true);
    if (smiles === "CCCC") expect(stored.bonds.every(bond => !bond.bondStyle && !bond.stereo)).toBe(true);
  });

  const rxnAccepted = ["Depth", "Mirror", "explicit deuterium", "Agree", "No stereocenters", "E alkene", "Two fragments", "Naphthalene"];

  // The release reader pastes these RXN products as they are, without the 3D path that flattens them.
  const rxnFixtures = accepted.filter(fixture => rxnAccepted.includes(fixture.name));
  const pasteAloneAndInRxn = (block: string) => {
    const alone = getSelectedMolecule(normalizeCommittedDocument(paste(block).document))!;
    const result = pasteRxn(rxnText([flatBlock, block]));
    const molecules = moleculesOf(normalizeCommittedDocument(result.document));
    return { alone, result, molecules, product: molecules[1]! };
  };

  it.each(rxnFixtures)(
    "verifies $name inside RXN text exactly as when pasted alone", ({
      name, block, smiles, formula = "CBrClFI", charge = 0, atoms = 5, bonds = 4
    }) => {
      const expected = { smiles: identity(smiles).smiles, formula, formalCharge: charge, atomCount: atoms, bondCount: bonds };
      const { alone, result, molecules, product } = pasteAloneAndInRxn(block);
      expect(identity(alone.structure)).toEqual(expected);
      expect(result.status).toBe("Pasted 2 editable RXN molecule blocks");
      expect(molecules).toHaveLength(2);
      expect(molecules[0]!.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
      expect(product.structureFormat).toBe("molfile-v2000");
      const warnings: string[] = [];
      chemicalIdentitySource(product, warnings, "v2000");
      expect(warnings).toEqual([]);
      expect(identity(product.structure)).toEqual(expected);
      // The release RXN path draws this four-carbon chain with single bonds, so its drawn identity matches.
      if (name === "No stereocenters") expect(identity(chemicalIdentitySource(product, [], "v2000").molfile)).toEqual(expected);
    });

  it.each(rxnFixtures)(
    "verifies $name inside RXN text exactly as when pasted alone (release reader gap): the product is drawn flat as when pasted alone", { fails: releaseReaderRun }, ({
      block, smiles, wedge = false, formula = "CBrClFI", charge = 0, atoms = 5, bonds = 4
    }) => {
      const expected = { smiles: identity(smiles).smiles, formula, formalCharge: charge, atomCount: atoms, bondCount: bonds };
      const { alone, product } = pasteAloneAndInRxn(block);
      expect(identity(chemicalIdentitySource(product, [], "v2000").molfile)).toEqual(expected);
      expect(parseMolfileGraph(product.structure, { includeZ: true }).atoms.every(atom => atom.z === 0)).toBe(true);
      const drawnBonds = (molecule: MoleculeObject) =>
        molecule.bonds.map(bond => [bond.fromAtomId, bond.toAtomId, bond.order, bond.display?.bondStyle ?? ""]);
      expect(drawnBonds(product)).toEqual(drawnBonds(alone));
      const wedges = product.bonds.filter(bond => ["wedge", "hashed"].includes(bond.display?.bondStyle ?? ""));
      if (wedge) expect(wedges.some(bond => bond.fromAtomId === "atom_001")).toBe(true);
      else expect(wedges).toEqual([]);
    });

  const mappedAtom = atomLine(depthAtoms[0]!);
  const mappedDepth = depth.replace(mappedAtom, mappedAtom.slice(0, 60) + "  7" + mappedAtom.slice(63));

  const refusedInRxn: [name: string, block: string][] = [
    ["Disagree", disagree],
    ["Second conflict", secondConflict],
    ["allene", allene],
    ["mapped V2000", mappedDepth],
    ["unknown property", depth.replace("M  END", "M  UNS  1\nM  END")],
    ["V2000 count mismatch", depth.replace("\n  5  4 ", "\n  6  4 ")]
  ];
  // The standalone refusal passes on the release reader; the refusal inside RXN text is the gap.
  const refuseAlone = (block: string) => {
    const document = paste(depth).document;
    const alone = paste(block, document);
    return { document, alone, reason: alone.status.slice("3D MOL paste refused: ".length) };
  };

  it.each(refusedInRxn)("refuses %s inside RXN text as when pasted alone, naming its place", (_name, block) => {
    const { document, alone, reason } = refuseAlone(block);
    expect(document.selection.objectIds).toHaveLength(1);
    expect(alone.document).toBe(document);
    expect(alone.status.startsWith("3D MOL paste refused: ")).toBe(true);
    if (_name === "mapped V2000") expect(reason).toContain("atom map numbers");
    // The release reader still keeps the document and the selection when a V2000 count mismatch sits inside RXN text.
    if (_name === "V2000 count mismatch") {
      rxnPositions.forEach((_label, slot) => {
        const blocks = rxnPositions.map((_position, index) => index === slot ? block : flatBlock);
        const result = pasteRxn(rxnText(blocks, "  1  1  1"), document);
        expect(result.document).toBe(document);
        expect(result.document.selection).toBe(document.selection);
        expect(result.selectedObjectId).toBeUndefined();
      });
    }
  });

  it.each(refusedInRxn)("refuses %s inside RXN text as when pasted alone, naming its place (release reader gap): the RXN refusal", { fails: releaseReaderRun }, (_name, block) => {
    const { document, alone, reason } = refuseAlone(block);
    rxnPositions.forEach((label, slot) => {
      const blocks = rxnPositions.map((_position, index) => index === slot ? block : flatBlock);
      const result = pasteRxn(rxnText(blocks, "  1  1  1"), document);
      const status = `RXN paste refused: ${label} is a 3D MOL block, and ${reason}`;
      expect(result.status).toBe(status);
      expect(result.warnings).toContainEqual({ code: "clipboard.rxn_3d_paste", message: status });
      for (const { code } of alone.warnings) expect(result.warnings).toContainEqual({ code, message: status });
      // MainWindow records an undo entry only for a changed document.
      expect(result.document).toBe(document);
      expect(result.document.selection).toBe(document.selection);
      expect(result.selectedObjectId).toBeUndefined();
    });
  });

  it.each([[depth, depthSmiles], [mirror, mirrorSmiles]])("keeps a mirror's identity through save, reopen and Copy As MOL",
    async (block, smiles) => {
      const document = normalizeCommittedDocument(paste(block).document);
      const reopened = openNativeDocument(serializeDocument(document)).document;
      expect(reopened).toBeDefined();
      const copied = await copyAsMolfileForExport(reopened!, "v2000");
      expect(copied).toBeDefined();
      expect(identity(copied!)).toEqual(identity(smiles));
    });

  const relative = v3000.replace("M  V30 4 1 1 5", "M  V30 4 1 1 5 CFG=1")
    .replace("M  V30 END CTAB", "M  V30 BEGIN COLLECTION\nM  V30 MDLV30/STEREL1 ATOMS=(1 1)\nM  V30 END COLLECTION\nM  V30 END CTAB");
  const sru = carbonChain.replace("M  END", ["M  STY  1   1 SRU", "M  SAL   1  2   2   3",
    "M  SBL   1  2   1   3", "M  SMT   1 n", "M  SCN  1   1 EU", "M  END"].join("\n"));
  const sup = v3000Block("Expanded SUP", depthAtoms, depthBonds, ['1 SUP 0 ATOMS=(2 1 5) XBONDS=(3 1 2 3) LABEL="R"']);

  it("refuses both allene mirrors even though RDKit gives them the same plain SMILES", () => {
    const document = paste(depth).document;
    expect(identity(allene).smiles).toBe("CC=C=CC");
    expect(identity(alleneMirror)).toEqual(identity(allene));
    refuse(allene, axialRefusal, document);
    refuse(alleneMirror, axialRefusal, document);
  });

  it("refuses a biaryl axis with encoded atropisomeric stereo", () => {
    const smiles = "Cc1cccc(Cl)c1-c1c(F)cccc1Br";
    const mol = rdkit.get_mol(`${smiles} |wU:7.6|`) as ReturnType<typeof rdkit.get_mol> &
      { get_v3Kmolblock(): string };
    let planar: string;
    try {
      expect(mol.set_new_coords!(false)).toBe(true);
      planar = mol.get_v3Kmolblock();
    } finally { mol.delete(); }
    // Give the second ring depth without changing RDKit's atropisomer wedge record.
    const block = source3d(planar).split("\n").map(line => {
      const fields = line.split(/\s+/);
      if (/^M  V30 (?:9|1[0-6]) (?:C|F|Br) /.test(line)) {
        const x = Number(fields[4]), y = Number(fields[5]);
        return `M  V30 ${fields[2]} ${fields[3]} ${x} ${y} ${(x - y / Math.sqrt(3)) / 2} 0`;
      }
      return line;
    }).join("\n");
    const source = rdkit.get_mol(block)!;
    try {
      expect(source.get_json!()).toMatch(/"stereo":"atrop_(?:cw|ccw)"/);
      expect(source.get_smiles!()).toBe(identity(smiles).smiles);
    } finally { source.delete(); }
    refuse(block, "3D MOL paste refused: atropisomeric (axial) stereo cannot be drawn.");
  });

  it.each([
    ["Disagree", disagree, "the wedge and depth disagree at atom 1."],
    ["Second conflict", secondConflict, "the wedge and depth disagree at atom 6."],
    ["Relative", relative, "the source contains enhanced or relative stereochemistry."],
    ["SRU", sru, "the SRU S-group cannot be kept in the drawing."],
    ["expanded SUP", sup, "the SUP S-group cannot be kept in the drawing."],
    ["long cumulene", longCumulene, "cumulene (axial) stereo cannot be verified in a flat drawing."],
    ["geometric cumulene", geometricCumulene, "cumulene cis/trans stereo cannot be verified in a flat drawing."],
    ["missing V3000 depth and map", v3000.replace("2 F 1 0 0 0", "2 F 1 0"), "atom 2 has missing depth."],
    ["missing V3000 depth", v3000.replace("2 F 1 0 0 0", "2 F 1 0 0"), "atom 2 has missing depth."],
    ["blank V3000 depth", v3000.replace("2 F 1 0 0 0", '2 F 1 0 "" 0'), "atom 2 has blank depth."],
    ["nonfinite V3000 depth", v3000.replace("2 F 1 0 0 0", "2 F 1 0 Infinity 0"), "atom 2 has nonfinite depth."],
    ["Query", v3000.replace("2 F ", "2 [C,N] "), "the source contains query atoms, query bonds or atom lists."],
    ["Quoted query", v3000.replace("2 F ", '2 "NOT [C,N]" '), "the source contains query atoms, query bonds or atom lists."],
    ["Mapped", v3000.replace("1 C 0 0 0 0", "1 C 0 0 0 7"), "the source contains atom map numbers."],
    ["missing V3000 counts line", v3000.split("\n").filter(line => !line.endsWith("999 V3000")).join("\n"),
      "the block's header could not be read."],
    ["count mismatch", v3000.replace("COUNTS 5 4", "COUNTS 5 5"), "the source contains a record the MOL reader skipped."],
    ["V2000 count mismatch", depth.replace("\n  5  4 ", "\n  6  4 "), "the source contains a record the MOL reader skipped."],
    ["unknown property", depth.replace("M  END", "M  UNS  1\nM  END"), "the source contains a record the MOL reader skipped."],
    ["indeterminate order", v3000.replace("M  V30 4 1 1 5", "M  V30 4 0 1 5"), "the source has an indeterminate bond order."],
    ["duplicate endpoint pair", v3000.replace("M  V30 4 1 1 5", "M  V30 4 1 2 1"),
      "the drawing does not match the source chemistry or stereochemistry."]
  ])("refuses %s and keeps the current selection", (_name, block, status) => {
    const document = paste(depth).document;
    expect(document.selection.objectIds).toHaveLength(1);
    refuse(block, `3D MOL paste refused: ${status}`, document);
  });

  const hapto3dAtoms: AtomRow[] = [
    [0, 0, 0.5, "Fe"], [1, 1, 0, "C"], [1.299, 0.75, -0.4, "C"], [0.6, 0.6, 0.2, "*"]
  ];
  const hapto3d = v3000Block("Hapto 3D", hapto3dAtoms, [[2, 3, 1, 0], [1, 4, 1, 0]]);
  const hapto2d = v3000Block("Hapto 2D", hapto3dAtoms.map(([x, y, , element]) => [x, y, 0, element]), [[2, 3, 1, 0], [1, 4, 1, 0]]);

  it.each([
    ["inline Endpts=/ATTACH=", "M  V30 2 1 1 4 Endpts=(2 2 3) ATTACH=ALL", "Endpts=(2 2 3)"],
    ["wrapped ENDPTS=/ATTACH=", "M  V30 2 1 1 4-\nM  V30  ENDPTS=(2 2 3) ATTACH=ALL", "ENDPTS=(2 2 3)"]
  ])("refuses 3D V3000 %s with the parser's bond-naming message", (_name, bondRecord, endpointsText) => {
    const block3d = hapto3d.replace("M  V30 2 1 1 4", bondRecord);
    const block2d = hapto2d.replace("M  V30 2 1 1 4", bondRecord);
    const expected = "ChemDraft detected a MOL structure on the clipboard, but could not parse it: " +
      `V3000 bond 2 is a bond with several end points ("${endpointsText}"), which ChemDraft cannot represent.`;
    const document = paste(depth).document;
    expect(document.selection.objectIds).toHaveLength(1);
    const result = paste(block3d, document);
    expect(result.status).toContain("V3000 bond 2 is a bond with several end points");
    expect(result.status).toBe(expected);
    expect(result.status).toBe(paste(block2d, document).status);
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: "clipboard.molfile_parse_failed", message: expected
    }));
    // MainWindow records an undo entry only for a changed document.
    expect(result.document).toBe(document);
    expect(result.document.selection).toBe(document.selection);
    expect(result.selectedObjectId).toBeUndefined();
  });

  it("still refuses a 3D V3000 file with a genuinely skipped record using the generic skipped message", () => {
    const document = paste(depth).document;
    expect(document.selection.objectIds).toHaveLength(1);
    const skippedBond = hapto3d.replace("M  V30 2 1 1 4", 'M  V30 2 1 "1"2 99');
    const skippedAtom = hapto3d.replace("3 C 1.299 0.75 -0.4 0", "3 C bad 0.75 -0.4 0");
    refuse(skippedBond, "3D MOL paste refused: the source contains a record the MOL reader skipped.", document);
    refuse(skippedAtom, "3D MOL paste refused: the source contains a record the MOL reader skipped.", document);
  });

  const depthCharges = [
    [depth.replace("M  END", "M  CHG  1   2 1.5\nM  END"), 'V2000 atom 2 has M  CHG charge "1.5"'],
    [v3000.replace("2 F 1 0 0 0", "2 F 1 0 0 0 CHG=1.5"), "V3000 atom 2 (F) has CHG=1.5"]
  ] as const;
  // The release reader refuses these too, with a generic 3D message; the specific charge refusal is the gap.
  it.each(depthCharges)("shows the specific charge refusal for a depth-bearing paste", (block) => {
    const document = paste(depth).document;
    const result = paste(block, document);
    expect(result.document).toBe(document);
    expect(result.selectedObjectId).toBeUndefined();
  });

  it.each(depthCharges)("shows the specific charge refusal for a depth-bearing paste (release reader gap): the charge refusal message", { fails: releaseReaderRun }, (block, message) => {
    const result = paste(block, paste(depth).document);
    expect(result.status).toContain(`MOL paste refused: ${message}; the charge must be an integer.`);
  });

  it("refuses a final read-back with the opposite handedness", () => {
    const document = paste(depth).document;
    const original = rdkit.get_mol.bind(rdkit);
    const read = vi.spyOn(rdkit, "get_mol").mockImplementation((text, options) =>
      original(text.startsWith("\n  ChemDraft\n") ? mirrorSmiles : text, options));
    try {
      refuse(depth, mismatch, document);
      expect(read.mock.calls.some(([text]) => text.startsWith("\n  ChemDraft\n"))).toBe(true);
    } finally { read.mockRestore(); }
  });
});

it("reads quoted V3000 and loose V2000 depth only when requested", () => {
  const quoted = v3000.replace("5 I ", '5 "I" ');
  expect(parseMolfileGraph(quoted, { includeZ: true }).atoms[4]?.z).toBe(1);
  const singleAtom = v2000("Loose", [[1, 2, 3, "C"]], []).replace(atomLine([1, 2, 3, "C"]), "1 2 3 C");
  expect(parseMolfileGraph(singleAtom, { includeZ: true }).atoms[0]?.z).toBe(3);
  expect(parseMolfileGraph(singleAtom)).toEqual({
    format: "molfile-v2000", atoms: [{ id: "atom_001", element: "C", x: 1, y: 2, formalCharge: 0 }], bonds: [], warnings: []
  });
  expect(parseMolfileGraph(quoted)).toEqual(parseMolfileGraph(v3000));
  expect(parseMolfileGraph(quoted).atoms.every(atom => !Object.hasOwn(atom, "z"))).toBe(true);
});

it.each([
  ["missing", "1 2"],
  ["blank", coordinate(1) + coordinate(2) + "          " + atomLine([1, 2, 3, "C"]).slice(30)],
  ["nonfinite", coordinate(1) + coordinate(2) + "  Infinity" + atomLine([1, 2, 3, "C"]).slice(30)]
])("rejects %s V2000 depth at the source atom number", (reason, row) => {
  const text = v2000("Invalid depth", [[1, 2, 3, "C"]], []).replace(atomLine([1, 2, 3, "C"]), row);
  expect(() => parseMolfileGraph(text, { includeZ: true })).toThrow(`3D MOL paste refused: atom 1 has ${reason} depth.`);
});
