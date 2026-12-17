// Clean Up's stereo guard. Clean Up moves coordinates only (AGENTS.md section 7), but the
// polygon-and-tree layout can hand back another stereoisomer, and the engine re-layout can give a
// double bond an E/Z the drawing never had. The guard reads each changed structure as Copy As
// SMILES exports it (RDKit's isomeric SMILES of the export molfile), before and after, and keeps
// the drawing when its stereo differs or cannot be checked, naming the double bond or stereocenter. Each
// molecule is pasted as SMILES the way the desktop paste does it, cleaned up, and run through
// MainWindow's commit funnel; what the app writes for it (the exported SMILES and the formula) is
// compared before and after. Harness adapted from the 2026-11-25 silent-chemistry sweep.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { molfileWritableBonds, moleculeToMolfileV2000, nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { cleanUpMoleculeSelection2d, insertSmilesMolecule, moleculeSmiles, nativeSingleBondGraphMetadata, pastedStructureDepictionFromMolfile, stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import * as ocl from "@chemdraft/ocl-adapter";
import { reflectPointAcrossLine } from "@chemdraft/layout-engine";
import { generateSmiles2DMolfile, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import * as w from "./documentWorkflow";
import { PRESERVE_CHEMISTRY, loadCommitStereoEngine, policyChemistryRefusals } from "./commitChemistryGuard";
import {
  CLEAN_UP_STEREO_READER_UNAVAILABLE, cleanUpSkipStatus, cleanUpStereoVerdict,
  cleanUpStructureNames, loadCleanUpStereoReader, type CleanUpSkip, type CleanUpStereoReader, type CleanUpStereoReading
} from "./cleanUpStereoGuard";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
let reader: CleanUpStereoReader;
beforeAll(async () => {
  installRealRdkitModuleLoader();
  expect(await loadCommitStereoEngine()).toBeDefined();
  reader = (await loadCleanUpStereoReader())!;
  expect(reader).toBeDefined();
});
afterAll(() => resetRdkitForTesting());

type Skipped = CleanUpSkip[];

const moleculesOf = (d: ChemDraftDocument) => d.pages[0]!.objects.filter((o): o is MoleculeObject => o.type === "molecule");
const last = (d: ChemDraftDocument) => moleculesOf(d).at(-1)!;
const byId = (d: ChemDraftDocument, id: string) => moleculesOf(d).find(m => m.id === id)!;
const coordinates = (m: MoleculeObject) => JSON.stringify(m.atoms.map(a => [a.id, a.x, a.y]));

/** MainWindow `prepareDocumentCommit`. */
function preparedForCommit(before: ChemDraftDocument, next: ChemDraftDocument): ChemDraftDocument {
  return w.normalizeCommittedDocument(w.carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY));
}
/** MainWindow `prepareDocumentCommit` + `commitChemistryRefusal`. */
function committed(before: ChemDraftDocument, next: ChemDraftDocument): ChemDraftDocument {
  const after = preparedForCommit(before, next);
  expect(policyChemistryRefusals(PRESERVE_CHEMISTRY, { before, next, after, normalize: w.committedNormalForm, markAtoms: w.committedElectronMarkAtoms })).toEqual([]);
  return after;
}
/** What Copy As SMILES writes for the molecule, and its formula. */
async function written(m: MoleculeObject): Promise<string> {
  const smiles = await moleculeSmiles(m, 0, [] as never, computeStructureIdentifiers);
  return `${smiles} ${nativeSingleBondGraphMetadata(m.atoms, m.bonds).formula}`;
}
/** The desktop SMILES paste, optionally into an existing document. */
async function drawn(smiles: string, into = w.createPhase4Document("t"), at = { x: 300, y: 300 }): Promise<{ d: ChemDraftDocument; m: MoleculeObject }> {
  const depiction = pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile(smiles));
  const d = w.normalizeCommittedDocument(insertSmilesMolecule(into, at, depiction, smiles, w.SMILES_PASTE_OPTIONS));
  return { d, m: last(d) };
}
/** Clean Up 2D with the guard, as MainWindow runs it. `stereoReader: null` runs it with no reader loaded. */
async function guardedCleanUp(d: ChemDraftDocument, ids: readonly string[], stereoReader: CleanUpStereoReader | null = reader) {
  const skipped: Skipped = [];
  return { document: await w.cleanUpNativeMolecules2dGuarded(d, ids, { stereoReader: stereoReader ?? undefined, skipped }), skipped };
}
/** The status MainWindow shows for the skips of one Clean Up of `ids` in `d`. */
const statusOf = (d: ChemDraftDocument, ids: readonly string[], skipped: Skipped) => cleanUpSkipStatus(skipped, ids.map(id => byId(d, id)));
/** Nudge every atom so an already tidy paste has something to clean up. Deterministic. */
function scuffed(d: ChemDraftDocument, id: string): ChemDraftDocument {
  return withMolecule(d, id, m => ({ ...m, atoms: m.atoms.map((a, i) => ({ ...a, x: a.x + ((i * 7) % 5) - 2, y: a.y + ((i * 11) % 7) - 3 })) }));
}
/** The document with one molecule replaced. */
function withMolecule(d: ChemDraftDocument, id: string, change: (m: MoleculeObject) => MoleculeObject): ChemDraftDocument {
  return { ...d, pages: d.pages.map(page => ({ ...page, objects: page.objects.map(o => o.type === "molecule" && o.id === id ? change(o) : o) })) };
}
/** The molecule's atoms placed at `points`, in atom order, and (when given) its bond styles. */
function placed(d: ChemDraftDocument, id: string, points: readonly (readonly [number, number])[],
  styles?: Readonly<Record<string, "wedge" | "hashed">>): ChemDraftDocument {
  return withMolecule(d, id, m => ({
    ...m,
    atoms: m.atoms.map((a, i) => ({ ...a, x: points[i]![0], y: points[i]![1] })),
    // Styles are keyed by the bond's far atom; every other bond is drawn plain.
    bonds: styles ? m.bonds.map(b => styles[b.toAtomId] ? { ...b, display: { ...b.display, bondStyle: styles[b.toAtomId]! } } : { ...b, display: undefined }) : m.bonds
  }));
}
/** A reader that counts the molecules it is asked to read. */
function countingReader() {
  const read: MoleculeObject[] = [];
  const counted: CleanUpStereoReader = molecule => { read.push(molecule); return reader(molecule); };
  return { read, counted };
}
/** The RDKit reading of a molecule; fails the test when it cannot be read. */
async function reading(m: MoleculeObject): Promise<CleanUpStereoReading> {
  const result = await reader(m);
  if (!result.ok) throw new Error(result.detail);
  return result.reading;
}
/** RDKit's word for one drawn double bond's E/Z ("cis", "trans", "either" when drawn in line), or
 *  undefined when it reads none. */
async function ezOf(m: MoleculeObject, bondId: string): Promise<string | undefined> {
  const bond = m.bonds.find(b => b.id === bondId)!;
  const [i, j] = [bond.fromAtomId, bond.toAtomId].map(id => m.atoms.findIndex(a => a.id === id)).sort((a, b) => a - b);
  return (await reading(m)).doubleBonds.get(`${i}-${j}`);
}
/** The first double bond outside any ring whose ends each have another neighbor. */
function chainDoubleBond(m: MoleculeObject): string {
  const degree = new Map<string, number>();
  for (const b of m.bonds) for (const id of [b.fromAtomId, b.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
  /** True when the bond's ends stay connected without it. */
  const inRing = (bond: MoleculeObject["bonds"][number]) => {
    const seen = new Set([bond.fromAtomId]);
    for (const id of seen) for (const b of m.bonds) {
      if (b === bond) continue;
      if (b.fromAtomId === id) seen.add(b.toAtomId);
      if (b.toAtomId === id) seen.add(b.fromAtomId);
    }
    return seen.has(bond.toAtomId);
  };
  return m.bonds.find(b => b.order === "double" && !inRing(b) && degree.get(b.fromAtomId)! >= 2 && degree.get(b.toAtomId)! >= 2)!.id;
}

// The 16 recorded flips from the 2026-11-25 sweep (glucose, menthol, a sulfoxide, 1-phenylethanol,
// ibuprofen, cinnamic acid, an imine, an oxime ...). Whether a molecule breaks depends on how the
// paste happens to draw it. In 1.2.4 the layout stopped measuring each chain atom's incoming bond
// in the old drawing while placing it in the new layout (cleanUpOverlap124.test.ts); that frame
// mix-up caused 12 of them. Of the four left, glucose, menthol and 2-methyloxane flip through
// ring winding, which the layout still does not keep. (E)-cyclooctene, C1=C/CCCCCC/1, does not:
// the regular polygon puts both ring continuations of its double bond on the same side of that
// bond (inside the ring), which is Z, and reversing the winding leaves them on the same side. The
// guard is what holds all four.
// The recorded flips the layout still makes (see FIXED_IN_124 below for the rest).
const CLEAN_UP_BREAKS = ["O[C@H]1[C@H](O)[C@@H](O)[C@H](O)[C@H](CO)O1", "CC(C)[C@@H]1CC[C@@H](C)C[C@H]1O", "C[C@H]1CCCCO1", "C1=C/CCCCCC/1"];
const FIXED_IN_124 = ["C[S@](=O)c1ccccc1", "C[C@@H](O)c1ccccc1", "C[C@H](O)c1ccccc1", "C[C@H](N)c1ccccc1",
  "C[C@H](O)c1ccncc1", "CC(C)Cc1ccc(cc1)[C@H](C)C(=O)O", "C[C@@H](C(=O)O)c1ccc(cc1)CC(C)C", "O=C(O)/C=C/c1ccccc1", "C/N=C/c1ccccc1", "C/C=C/c1ccccc1", "CC/C=C/C1CCCCC1", "O/N=C/c1ccccc1"];

// Common stereo molecules with at most one ring per component (so Clean Up 2D takes the
// polygon-and-tree route), drawn as pasted SMILES.
const COMMON_STEREO = [
  // amino acids
  "C[C@H](N)C(=O)O", "C[C@@H](N)C(=O)O", "N[C@@H](CO)C(=O)O", "C[C@@H](O)[C@H](N)C(=O)O", "CC(C)[C@H](N)C(=O)O", "CC(C)C[C@H](N)C(=O)O",
  "CC[C@H](C)[C@H](N)C(=O)O", "N[C@@H](Cc1ccccc1)C(=O)O", "N[C@@H](CS)C(=O)O", "CSCC[C@H](N)C(=O)O", "N[C@@H](CC(=O)O)C(=O)O", "N[C@@H](CCC(=O)O)C(=O)O",
  "NCCCC[C@H](N)C(=O)O", "OC(=O)[C@@H]1CCCN1", "N[C@@H](Cc1ccc(O)cc1)C(=O)O", "NC(=O)CC[C@H](N)C(=O)O", "NC(=N)NCCC[C@H](N)C(=O)O",
  // sugars and hydroxy acids
  "OC[C@H]1O[C@H](O)[C@H](O)[C@@H](O)[C@@H]1O", "OC[C@@H](O)[C@@H](O)[C@H](O)[C@@H](O)C=O", "OC[C@@H](O)[C@@H](O)[C@@H](O)C=O", "OC[C@@H](O)C=O",
  "OC[C@H]1O[C@@](O)(CO)[C@@H](O)[C@@H]1O", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@H]1O", "OC[C@H]1O[C@H](O)[C@@H](O)[C@@H](O)[C@@H]1O", "OC[C@H]1OC(O)C[C@@H]1O",
  "C[C@H](O)C(=O)O", "O[C@@H](CC(=O)O)C(=O)O", "O[C@H]([C@@H](O)C(=O)O)C(=O)O", "C[C@@H](O)CC(=O)O", "OC[C@H](O)[C@H]1OC(=O)C(O)=C1O",
  // terpenes
  "C=C(C)[C@@H]1CC=C(C)CC1", "CC1=CC[C@@H](CC1=O)C(C)=C", "CC(C)=CCC[C@@H](C)CCO", "CC(C)=CCC/C(C)=C/CO", "CC(C)=CCC/C(C)=C\\CO", "C=C[C@](C)(O)CCC=C(C)C",
  "CC1=CC[C@H](CC1)C(C)(C)O", "CC(C)[C@@H]1CC[C@@H](C)CC1=O", "CC(C)=CCC/C(C)=C/CC/C(C)=C/CO", "CC(C)=CCC[C@@H](C)CC=O", "CC1=C(C(C)(C)CCC1)/C=C/C(C)=O",
  // profens and other benzylic centers
  "C[C@H](C(=O)O)c1ccccc1", "C[C@@H](C(=O)O)c1ccccc1", "O[C@@H](C(=O)O)c1ccccc1", "C[C@H](N)Cc1ccccc1", "C[C@H](NC)[C@@H](O)c1ccccc1", "C[C@H](NC)[C@H](O)c1ccccc1",
  // E/Z alkenes
  "C/C=C/C", "C/C=C\\C", "C/C=C\\C(=O)O", "C/C=C/C(=O)O", "F/C=C/F", "Cl/C=C\\Cl", "CC/C=C/CC", "O=C/C=C/c1ccccc1", "COC(=O)/C=C/c1ccccc1",
  "C/C=C(\\C)C(=O)O", "C/C=C(/C)C(=O)O", "OC(=O)/C=C/C(=O)O", "OC(=O)/C=C\\C(=O)O", "CCC/C=C/C=O", "C/C=C/C=C/C(=O)O", "C/C=C\\c1ccccc1",
  // imines, oximes, hydrazones
  "C/N=C\\c1ccccc1", "O/N=C\\c1ccccc1", "C/C=N/O", "C/C=N\\O", "CC/C(C)=N/O", "C/C=N/N",
  // sulfoxides and other heteroatom centers
  "C[S@@](=O)c1ccccc1", "CC[S@](=O)CC1CC1", "Cc1ccc(cc1)[S@@](=O)C", "C[S@@](=O)CCCCN=C=S", "C[P@](=O)(OC)c1ccccc1",
  // small aliphatic centers and rings
  "CC[C@H](C)O", "C[C@@H]1CCCCC1=O", "ClC[C@@H]1CO1", "C[C@H]1CO1", "C[C@H]1CCCC[C@@H]1C", "C[C@H]1CCCC[C@H]1C", "F[C@H](Cl)Br",
  "C[N+](C)(C)C[C@@H](O)CC(=O)[O-]", "CC[C@@H](C)Cl"
];
const STEREO_SET = [...new Set([...CLEAN_UP_BREAKS, ...FIXED_IN_124, ...COMMON_STEREO])];

const NON_STEREO = ["CCO", "CCCCCC", "OC(=O)c1ccccc1", "OC1CCCCC1", "Cc1ccccc1", "CC(=O)c1ccccc1", "Nc1ccccc1", "c1ccncc1", "CCCC(=O)O", "CC(C)CO"];
function queryUnchecked(molecule: MoleculeObject) {
  const bond = molecule.bonds.find(bond => bond.order === "unknown")!;
  const name = (id: string) => {
    const index = molecule.atoms.findIndex(atom => atom.id === id);
    return `${molecule.atoms[index]!.element}${index + 1}`;
  };
  return `the structure checker couldn't read this molecule (unknown-order bond ${name(bond.fromAtomId)}-${name(bond.toAtomId)})`;
}

describe("Clean Up 2D stereo guard", () => {
  it("refuses every recorded flip, leaves each molecule exactly as drawn, and names what would change", async () => {
    for (const smiles of CLEAN_UP_BREAKS) {
      const { d, m } = await drawn(smiles);
      expect(w.moleculeHasFusedRingSystem(m), smiles).toBe(false);
      const before = await written(m);
      // Inspect the unguarded proposal after normalization, before the commit guard can refuse it.
      const unguarded = w.cleanUpNativeMolecules2d(d, [m.id]);
      const proposal = preparedForCommit(d, unguarded);
      expect(await written(last(proposal)), `${smiles} breaks without the guard`).not.toBe(before);

      const { document, skipped } = await guardedCleanUp(d, [m.id]);
      expect(skipped, smiles).toEqual([{ objectId: m.id, reason: "changed", detail: expect.stringMatching(/^it would (invert the stereocenter at|reverse the E\/Z geometry of its) /) }]);
      expect(document, smiles).toBe(d);
      const after = byId(committed(d, document), m.id);
      expect(coordinates(after), smiles).toBe(coordinates(m));
      expect(await written(after), smiles).toBe(before);
    }
  }, 120000);

  it("cleans the 12 flips the 1.2.4 layout fix removed, with their stereo unchanged", async () => {
    for (const smiles of FIXED_IN_124) {
      const { d, m } = await drawn(smiles);
      const before = await written(m);
      const { document, skipped } = await guardedCleanUp(d, [m.id]);
      expect(skipped, smiles).toEqual([]);
      expect(document, smiles).not.toBe(d);
      expect(await written(byId(committed(d, document), m.id)), smiles).toBe(before);
    }
  }, 120000);

  it("never changes the stereochemistry of any of 99 common stereo molecules, and cleans at least as many as before", async () => {
    expect(STEREO_SET.length).toBe(99);
    let cleaned = 0;
    const refused: string[] = [];
    for (const smiles of STEREO_SET) {
      const { d, m } = await drawn(smiles);
      expect(w.moleculeHasFusedRingSystem(m), smiles).toBe(false);
      const before = await written(m);
      const { document, skipped } = await guardedCleanUp(d, [m.id]);
      const after = byId(committed(d, document), m.id);
      if (skipped.length > 0) {
        refused.push(smiles);
        expect(skipped, smiles).toEqual([{ objectId: m.id, reason: "changed", detail: expect.stringMatching(/^it would /) }]);
        expect(document, smiles).toBe(d);
        expect(coordinates(after), smiles).toBe(coordinates(m));
      } else if (document !== d) {
        cleaned++;
      }
      expect(await written(after), smiles).toBe(before);
    }
    for (const smiles of CLEAN_UP_BREAKS) expect(refused).toContain(smiles);
    // The OpenChemLib-and-geometry guard this replaced (1.2.4 round 2): 62 cleaned, 10 refused,
    // 27 already clean. Reading the exported SMILES instead refuses only what really changes.
    expect(cleaned).toBeGreaterThanOrEqual(62);
    expect(refused.length).toBeLessThanOrEqual(10);
    console.info(`Clean Up stereo guard: ${STEREO_SET.length} stereo molecules, ${cleaned} cleaned, ${refused.length} refused, ` +
      `${STEREO_SET.length - cleaned - refused.length} already clean. Refused: ${refused.join(" ")}`);
  }, 240000);

  it("reads both drawings when cleaning a molecule without stereo", async () => {
    for (const smiles of NON_STEREO) {
      const pasted = await drawn(smiles);
      const d = scuffed(pasted.d, pasted.m.id);
      const m = byId(d, pasted.m.id);
      const { read, counted } = countingReader();
      const { document, skipped } = await guardedCleanUp(d, [m.id], counted);
      expect(read, smiles).toEqual([m, byId(document, m.id)]);
      expect(skipped, smiles).toEqual([]);
      expect(document, smiles).toEqual(w.cleanUpNativeMolecules2d(d, [m.id]));
      expect(coordinates(byId(document, m.id)), smiles).not.toBe(coordinates(m));
      expect(await written(byId(committed(d, document), m.id)), smiles).toBe(await written(m));
    }
  }, 120000);

  it("skips only the molecule that would flip in a mixed selection, and names it", async () => {
    const first = await drawn("C[C@H]1CCCCO1");
    const second = await drawn("CC(=O)c1ccccc1", first.d, { x: 600, y: 300 });
    const d = scuffed(second.d, second.m.id);
    const breaking = first.m, ordinary = byId(d, second.m.id);
    const { document, skipped } = await guardedCleanUp(d, [breaking.id, ordinary.id]);
    expect(skipped).toEqual([{ objectId: breaking.id, reason: "changed", detail: "it would invert the stereocenter at C2" }]);
    expect(byId(document, breaking.id)).toEqual(byId(d, breaking.id));
    expect(coordinates(byId(document, ordinary.id))).not.toBe(coordinates(ordinary));
    const after = committed(d, document);
    expect(coordinates(byId(after, breaking.id))).toBe(coordinates(breaking));
    expect(await written(byId(after, breaking.id))).toBe(await written(breaking));
    expect(statusOf(d, [breaking.id, ordinary.id], skipped)).toBe("Clean Up left C6H12O unchanged: it would invert the stereocenter at C2.");
  }, 60000);

  it("keeps a stereo molecule as drawn when the stereo reader did not load, and says so", async () => {
    const { d, m } = await drawn("C[S@](=O)c1ccccc1");
    const scuffedDocument = scuffed(d, m.id);
    const { document, skipped } = await guardedCleanUp(scuffedDocument, [m.id], null);
    expect(document).toBe(scuffedDocument);
    expect(skipped).toEqual([{ objectId: m.id, reason: "unchecked", detail: CLEAN_UP_STEREO_READER_UNAVAILABLE }]);
    setRdkitModuleLoader(async () => { throw new Error("WASM file is missing"); });
    try {
      let loadError: string | undefined;
      expect(await loadCleanUpStereoReader(message => { loadError = message; })).toBeUndefined();
      expect(cleanUpSkipStatus(skipped, [m], loadError))
        .toBe("Clean Up skipped this structure: the structure checker couldn't load (WASM file is missing).");
    } finally {
      installRealRdkitModuleLoader();
    }
  });

  it("reports the export limit for a stereo-marked structure with more than 999 atoms", async () => {
    const { m } = await drawn("CC");
    const chain = {
      ...m,
      atoms: Array.from({ length: 1001 }, (_, i) => ({ ...m.atoms[0]!, id: `c${i}`, x: i * 20 })),
      bonds: Array.from({ length: 1000 }, (_, i) => ({
        ...m.bonds[0]!, id: `b${i}`, fromAtomId: `c${i}`, toAtomId: `c${i + 1}`,
        ...(i === 0 ? { display: { bondStyle: "wedge" as const } } : {})
      }))
    };
    const verdict = await cleanUpStereoVerdict(chain, chain, reader);
    expect(verdict?.reason).toBe("unchecked");
    expect(cleanUpSkipStatus([{ objectId: chain.id, ...verdict! }], [chain]))
      .toBe("Clean Up skipped C1001H2004: the structure checker reads at most 999 atoms, and this molecule has 1,001.");
  });

  it("says the overflow count is after abbreviations are expanded, only when expansion changed it", async () => {
    const { m } = await drawn("CC");
    // 999 drawn atoms, the last an abbreviation (NMe2: three atoms), so 1,001 once expanded.
    const chain = {
      ...m,
      atoms: Array.from({ length: 999 }, (_, i) => ({ ...m.atoms[0]!, id: `c${i}`, x: i * 20,
        ...(i === 998 ? { element: "NMe2", labelLiteral: true } : {}) })),
      bonds: Array.from({ length: 998 }, (_, i) => ({
        ...m.bonds[0]!, id: `b${i}`, fromAtomId: `c${i}`, toAtomId: `c${i + 1}`,
        ...(i === 0 ? { display: { bondStyle: "wedge" as const } } : {})
      }))
    };
    const verdict = await cleanUpStereoVerdict(chain, chain, reader);
    expect(verdict?.reason).toBe("unchecked");
    expect(verdict?.detail).toBe("the structure checker reads at most 999 atoms, and this molecule has 1,001 with its abbreviations expanded");
    expect(cleanUpSkipStatus([{ objectId: chain.id, ...verdict! }], [chain]))
      .toMatch(/^Clean Up skipped .+: the structure checker reads at most 999 atoms, and this molecule has 1,001 with its abbreviations expanded\.$/);
  });

  it("counts bonds in the overflow sentence the way the V2000 writer does, leaving out a bond with a missing endpoint", async () => {
    const { m } = await drawn("CC");
    const chain = {
      ...m,
      atoms: Array.from({ length: 900 }, (_, i) => ({ ...m.atoms[0]!, id: `c${i}`, x: i * 20 })),
      bonds: [
        ...Array.from({ length: 1000 }, (_, i) => ({
          ...m.bonds[0]!, id: `b${i}`,
          fromAtomId: `c${i < 899 ? i : 0}`, toAtomId: `c${i < 899 ? i + 1 : i - 897}`,
          ...(i === 0 ? { display: { bondStyle: "wedge" as const } } : {})
        })),
        { ...m.bonds[0]!, id: "dangling", fromAtomId: "c0", toAtomId: "gone" }
      ]
    };
    expect(chain.bonds).toHaveLength(1001);
    const verdict = await cleanUpStereoVerdict(chain, chain, reader);
    expect(verdict?.reason).toBe("unchecked");
    expect(verdict?.detail).toBe("the structure checker reads at most 999 bonds, and this molecule has 1,000");
    // The sentence's count is the writer's own count, and the writer refuses with that same number.
    const writable = molfileWritableBonds(chain).length;
    expect(writable).toBe(1000);
    expect(verdict?.detail).toContain(`this molecule has ${writable.toLocaleString("en-US")}`);
    expect(() => moleculeToMolfileV2000(chain, { kekuleBondOrders: new Map() })).toThrow(`got 900 atoms, ${writable} bonds`);
  });

  it("says how many structures Clean Up skipped without claiming all of the targets", async () => {
    const { m } = await drawn("C[S@](=O)c1ccccc1");
    const second = { ...m, id: `${m.id}-second` };
    const clean = { ...m, id: `${m.id}-clean` };
    // Three targets, one already clean (it records no skip), two skipped.
    const skipped = [m, second].map(molecule => ({ objectId: molecule.id, reason: "unchecked" as const, detail: CLEAN_UP_STEREO_READER_UNAVAILABLE }));
    const status = cleanUpSkipStatus(skipped, [m, second, clean], "WASM file is missing");
    expect(status).toBe("Clean Up skipped 2 structures: the structure checker couldn't load (WASM file is missing).");
    expect(status).not.toMatch(/\ball\b/);
    expect(status).not.toMatch(/selected/);
  });

  it("reports the export limit with its count for a stereo-marked structure with more than 999 bonds", async () => {
    const { m } = await drawn("CC");
    const chain = {
      ...m,
      atoms: Array.from({ length: 900 }, (_, i) => ({ ...m.atoms[0]!, id: `c${i}`, x: i * 20 })),
      bonds: Array.from({ length: 1000 }, (_, i) => ({
        ...m.bonds[0]!, id: `b${i}`,
        fromAtomId: `c${i < 899 ? i : 0}`, toAtomId: `c${i < 899 ? i + 1 : i - 897}`,
        ...(i === 0 ? { display: { bondStyle: "wedge" as const } } : {})
      }))
    };
    const verdict = await cleanUpStereoVerdict(chain, chain, reader);
    expect(verdict?.reason).toBe("unchecked");
    expect(cleanUpSkipStatus([{ objectId: chain.id, ...verdict! }], [chain]))
      .toMatch(/^Clean Up skipped C900H\d+: the structure checker reads at most 999 bonds, and this molecule has 1,000\.$/);
  });

  it("says the checker could not load for several skipped structures without naming a selection", async () => {
    const { m } = await drawn("C[S@](=O)c1ccccc1");
    const second = { ...m, id: `${m.id}-second` };
    const skipped = [m, second].map(molecule => ({ objectId: molecule.id, reason: "unchecked" as const, detail: CLEAN_UP_STEREO_READER_UNAVAILABLE }));
    expect(cleanUpSkipStatus([...skipped, skipped[0]!], [m, second], "WASM file is missing"))
      .toBe("Clean Up skipped 2 structures: the structure checker couldn't load (WASM file is missing).");
  });

  it("reports the export valence diagnostic for a neutral four-bond nitrogen", async () => {
    const { m } = await drawn("C[N+](C)(C)C");
    const invalid = { ...m, atoms: m.atoms.map(atom => atom.element === "N" ? { ...atom, formalCharge: 0 } : atom),
      bonds: m.bonds.map((bond, i) => i === 0 ? { ...bond, display: { bondStyle: "wedge" as const } } : bond) };
    const verdict = await cleanUpStereoVerdict(invalid, invalid, reader);
    expect(verdict?.reason).toBe("unchecked");
    expect(cleanUpSkipStatus([{ objectId: invalid.id, ...verdict! }], [invalid]))
      .toBe("Clean Up skipped C4H12N: the structure checker couldn't read this molecule (N2 has charge 0, expected 1 for valence 4).");
  });

  it("compares the exported stereo by drawn atom and bond, and names each change", async () => {
    const { m } = await drawn("C[C@H](O)c1ccccc1");
    expect([...(await reading(m)).centers.keys()]).toEqual([1]);
    const mirrored = { ...m, atoms: m.atoms.map(a => ({ ...a, x: 600 - a.x })) };
    expect(await cleanUpStereoVerdict(m, mirrored, reader)).toEqual({ reason: "changed", detail: "it would invert the stereocenter at C2" });
    expect(await cleanUpStereoVerdict(m, m, reader)).toBeUndefined();
    const unwedged = { ...m, bonds: m.bonds.map(b => ({ ...b, display: undefined })) };
    expect(await cleanUpStereoVerdict(m, unwedged, reader)).toEqual({ reason: "changed", detail: "it would lose the stereocenter at C2" });
    expect(await cleanUpStereoVerdict(unwedged, m, reader)).toEqual({ reason: "changed", detail: "it would make C2 a stereocenter it is not drawn as" });
    const failing: CleanUpStereoReader = async () => ({ ok: false, detail: "the structure checker couldn't read this molecule (RDKit returned no usable structure)" });
    expect(await cleanUpStereoVerdict(m, m, failing)).toEqual({ reason: "unchecked", detail: "the structure checker couldn't read this molecule (RDKit returned no usable structure)" });
    expect(await cleanUpStereoVerdict(m, m, undefined)).toEqual({ reason: "unchecked", detail: CLEAN_UP_STEREO_READER_UNAVAILABLE });

    const { m: alkene } = await drawn("C/C=C/C");
    expect((await reading(alkene)).doubleBonds).toEqual(new Map([["1-2", "trans"]]));
    const bond = alkene.bonds.find(b => b.order === "double")!;
    // Reflect the far methyl across the double bond's line: the cis isomer.
    const cis = { ...alkene, atoms: alkene.atoms.map((a, i) => i === 3 ? { ...a, ...reflectPointAcrossLine(a, alkene.atoms[1]!, alkene.atoms[2]!) } : a) };
    expect(await ezOf(cis, bond.id)).toBe("cis");
    expect(await cleanUpStereoVerdict(alkene, cis, reader)).toEqual({ reason: "changed", detail: "it would reverse the E/Z geometry of its C2=C3 double bond" });
  });

  it("names structures by formula with their R groups and abbreviations, and tells isomers apart by place", async () => {
    const ortho = await drawn("CC(C)(C)c1ccccc1C(C)(C)C");
    const para = await drawn("CC(C)(C)c1ccc(cc1)C(C)(C)C", ortho.d, { x: 600, y: 300 });
    const meta = await drawn("CC(C)(C)c1cccc(c1)C(C)(C)C", para.d, { x: 900, y: 300 });
    const d = meta.d;
    // Replace a methyl with R1, and another molecule's with an OMe label.
    const methyl = (m: MoleculeObject) => m.atoms.findIndex(a => a.element === "C" && m.bonds.filter(b => b.fromAtomId === a.id || b.toAtomId === a.id).length === 1);
    const r = withMolecule(d, ortho.m.id, m => ({ ...m, atoms: m.atoms.map((a, i) => i === methyl(m) ? { ...a, element: "R1" } : a) }));
    const names = cleanUpStructureNames([byId(r, ortho.m.id), byId(r, para.m.id), byId(r, meta.m.id)]);
    expect(names.get(ortho.m.id)).toBe("C13H19 with R1");
    expect(names.get(para.m.id)).toBe("the leftmost C14H22");
    expect(names.get(meta.m.id)).toBe("the rightmost C14H22");
    const three = cleanUpStructureNames(moleculesOf(d));
    expect([...three.values()]).toEqual(["the leftmost C14H22", "the second C14H22 from the left", "the rightmost C14H22"]);
    const anisole = await drawn("COc1ccccc1");
    const ome = withMolecule(anisole.d, anisole.m.id, m => ({ ...m,
      atoms: m.atoms.filter((_, i) => i !== 0).map(a => a.element === "O" ? { ...a, element: "OMe", labelLiteral: true } : a),
      bonds: m.bonds.filter(b => b.fromAtomId !== m.atoms[0]!.id && b.toAtomId !== m.atoms[0]!.id) }));
    expect(cleanUpStructureNames([byId(ome, anisole.m.id)]).get(anisole.m.id)).toBe("C7H8O with OMe");

    expect(cleanUpSkipStatus([], [])).toBeUndefined();
    const skips = moleculesOf(d).map(m => ({ objectId: m.id, reason: "layout" as const, detail: "tidying it would have crossed bonds" }));
    expect(cleanUpSkipStatus([...skips, { objectId: "other", reason: "changed", detail: "it would invert the stereocenter at C2" }], moleculesOf(d)))
      .toBe("Clean Up left the leftmost C14H22 unchanged: tidying it would have crossed bonds. Clean Up left the second C14H22 from the left unchanged: " +
        "tidying it would have crossed bonds. Clean Up left the rightmost C14H22 unchanged: tidying it would have crossed bonds. It also left 1 more structure unchanged.");
  }, 60000);
});

// The reviewed drawings (Clean Up review, 2026-12-01). OpenChemLib's descriptors, and a second
// reading of the drawing's own geometry, each missed a change Copy As SMILES shows: OpenChemLib
// reads no stereo double bond in [H]/N=C(/F)Br, and the wedge-volume reading gave the same hand
// before and after a real inversion. Each is placed exactly as reported (atom order as pasted).
describe("Clean Up keeps the exported stereo of the reviewed drawings", () => {
  const FCClBrI = "F[C@@](Cl)(Br)I";
  const INVERTED_CENTER: readonly [number, number][] = [[329, 274], [256, 330], [266, 263], [336, 319], [261, 295]];
  const CLEANABLE_CENTER: readonly [number, number][] = [[342, 287], [288, 284], [280, 343], [281, 318], [289, 329]];
  /** C2 to F hashed and C2 to Cl wedged, as reported (the paste draws one wedge, to F). */
  const HASH_F_WEDGE_CL = { a0: "hashed", a2: "wedge" } as const;

  async function expectKept(smiles: string, d: ChemDraftDocument, id: string, before: string, detail: string, name: string) {
    expect((await written(byId(d, id))).startsWith(`${before} `), smiles).toBe(true);
    const unguarded = byId(w.cleanUpNativeMolecules2d(d, [id]), id);
    expect((await written(unguarded)).startsWith(`${before} `), `${smiles} changes without the guard`).toBe(false);
    const { document, skipped } = await guardedCleanUp(d, [id]);
    expect(document).toBe(d);
    expect(skipped).toEqual([{ objectId: id, reason: "changed", detail }]);
    expect(statusOf(d, [id], skipped)).toBe(`Clean Up left ${name} unchanged: ${detail}.`);
    expect((await written(byId(committed(d, document), id))).startsWith(`${before} `)).toBe(true);
  }

  it("1. [H]/N=C(/F)Br: keeps its E/Z, naming N2=C3, though OpenChemLib reads no stereo double bond", async () => {
    const pasted = await drawn("[H]/N=C(/F)Br");
    expect(pasted.m.atoms.map(a => a.element)).toEqual(["H", "N", "C", "F", "Br"]);
    const d = placed(pasted.d, pasted.m.id, [[253, 254], [250, 304], [271, 301], [339, 289], [341, 258]]);
    expect(ocl.perceiveDoubleBondStereoFromMolfile(stereoPerceptionMolfile(byId(d, pasted.m.id)))).toEqual([]);
    await expectKept("[H]/N=C(/F)Br", d, pasted.m.id, "[H]/N=C(/F)Br", "it would reverse the E/Z geometry of its N2=C3 double bond", "CHBrFN");
  }, 60000);

  it("2. F[C@@](Cl)(Br)I with C2-F hashed and C2-Cl wedged: keeps its center, naming C2", async () => {
    const pasted = await drawn(FCClBrI);
    expect(pasted.m.atoms.map(a => a.element)).toEqual(["F", "C", "Cl", "Br", "I"]);
    const d = placed(pasted.d, pasted.m.id, INVERTED_CENTER, HASH_F_WEDGE_CL);
    await expectKept(FCClBrI, d, pasted.m.id, "F[C@@](Cl)(Br)I", "it would invert the stereocenter at C2", "CBrClFI");
  }, 60000);

  it("3. a single hash that leaves the center undefined does not gain a configuration", async () => {
    const pasted = await drawn(FCClBrI);
    const d = placed(pasted.d, pasted.m.id, INVERTED_CENTER, { a0: "hashed" });
    expect((await reading(byId(d, pasted.m.id))).centers.size).toBe(0);
    await expectKept(FCClBrI, d, pasted.m.id, "FC(Cl)(Br)I", "it would make C2 a stereocenter it is not drawn as", "CBrClFI");
  }, 60000);

  it("4. the same center drawn so Clean Up keeps it is cleaned, not refused", async () => {
    const pasted = await drawn(FCClBrI);
    const d = placed(pasted.d, pasted.m.id, CLEANABLE_CENTER, HASH_F_WEDGE_CL);
    const before = await written(byId(d, pasted.m.id));
    expect(before.startsWith("F[C@](Cl)(Br)I ")).toBe(true);
    const { document, skipped } = await guardedCleanUp(d, [pasted.m.id]);
    expect(skipped).toEqual([]);
    expect(document).not.toBe(d);
    expect(await written(byId(committed(d, document), pasted.m.id))).toBe(before);
  }, 60000);

  it("5. trans-cyclooctene: keeps its E/Z and names the C1=C2 double bond", async () => {
    const { d, m } = await drawn("C1=C/CCCCCC/1");
    await expectKept("C1=C/CCCCCC/1", d, m.id, "C1=C/CCCCCC/1", "it would reverse the E/Z geometry of its C1=C2 double bond", "C8H14");
  }, 60000);

  it("keeps an alkene with one substituent in line whose layout would reverse the E/Z the other one settles", async () => {
    // Bromine drawn on the line of the double bond; iodine, at the same end, still settles E/Z for
    // Copy As SMILES, and the tidy layout would reverse it. The drawing-geometry reading this guard
    // replaced refused it only as ambiguous; the export reading names the reversal.
    const pasted = await drawn("Cl/C(F)=C(/Br)I");
    const m = pasted.m;
    const [c2, c4] = [m.atoms[1]!, m.atoms[3]!];
    const d = placed(pasted.d, m.id, m.atoms.map((a, i) => i === 4
      ? [c4.x + (c4.x - c2.x) * 0.9, c4.y + (c4.y - c2.y) * 0.9] as const : [a.x, a.y] as const));
    expect(await ezOf(byId(d, m.id), m.bonds.find(b => b.order === "double")!.id)).toBe("trans");
    await expectKept("Cl/C(F)=C(/Br)I", d, m.id, "F/C(Cl)=C(\\Br)I", "it would reverse the E/Z geometry of its C2=C4 double bond", "C2BrClFI");
  }, 60000);

  it("keeps an alkene whose only substituent at one end is drawn in line, which Copy As SMILES writes without E/Z", async () => {
    const pasted = await drawn("C/C=C/C");
    const bondId = chainDoubleBond(pasted.m);
    const d = withMolecule(pasted.d, pasted.m.id, m => inLine(m, bondId));
    expect(await ezOf(byId(d, pasted.m.id), bondId)).toBe("either");
    await expectKept("C/C=C/C", d, pasted.m.id, "CC=CC", "it would give its C2=C3 double bond an E/Z geometry it is not drawn with", "C4H8");
  }, 60000);

  it("6. Cl/C(F)=C(/Br)I drawn with Cl and F on one side: keeps its E/Z, naming C2=C4", async () => {
    const pasted = await drawn("Cl/C(F)=C(/Br)I");
    expect(pasted.m.atoms.map(a => a.element)).toEqual(["Cl", "C", "F", "C", "Br", "I"]);
    const d = placed(pasted.d, pasted.m.id, [[268.04, 304.17], [302.34, 311.14], [282.88, 271.16], [319.09, 287.93], [330.79, 266.39], [318.77, 330.02]]);
    await expectKept("Cl/C(F)=C(/Br)I", d, pasted.m.id, "F/C(Cl)=C(/Br)I", "it would reverse the E/Z geometry of its C2=C4 double bond", "C2BrClFI");
  }, 60000);
});

// Round 4 of the 1.2.4 review. The guard compares RDKit's chiral tag at every atom and cis/trans at
// every double bond, not only the canonical SMILES, and decides which structures to read on the
// molecule Copy As SMILES exports, not on the drawn graph. Each drawing below changed silently under
// round 3: the first because its SMILES stays the same, the other two because the drawn graph showed
// no double bond that could carry E/Z, so the reading was skipped.
describe("Clean Up compares every exported stereo element, judged on the exported molecule", () => {
  /** A regular octagon of 26 px bonds around (300, 300); atom i at i * 45 degrees. */
  const OCTAGON = Array.from({ length: 8 }, (_, i) =>
    [300 + 13 / Math.sin(Math.PI / 8) * Math.cos(i * Math.PI / 4), 300 + 13 / Math.sin(Math.PI / 8) * Math.sin(i * Math.PI / 4)] as const);

  async function expectRefused(d: ChemDraftDocument, id: string, detail: string, name: string) {
    const before = await written(byId(d, id));
    const { document, skipped } = await guardedCleanUp(d, [id]);
    expect(skipped).toEqual([{ objectId: id, reason: "changed", detail }]);
    expect(document).toBe(d);
    expect(statusOf(d, [id], skipped)).toBe(`Clean Up left ${name} unchanged: ${detail}.`);
    expect(await written(byId(committed(d, document), id))).toBe(before);
  }
  /** cis-1,2-Dimethylcyclohexane (meso), mirrored left to right. */
  async function mirroredMeso() {
    const pasted = await drawn("C[C@H]1CCCC[C@H]1C");
    const d = withMolecule(pasted.d, pasted.m.id, m => ({ ...m, atoms: m.atoms.map(a => ({ ...a, x: 600 - a.x })) }));
    return { d, m: byId(d, pasted.m.id) };
  }
  /** C-C=CMeEt drawn in a straight line: the abbreviation carries the alkene's other substituents. */
  async function abbreviatedAlkene() {
    const pasted = await drawn("CC=C");
    const d = withMolecule(pasted.d, pasted.m.id, m => ({ ...m, atoms: m.atoms.map((a, i) =>
      ({ ...a, x: [220, 250, 275][i]!, y: 250, ...(i === 2 ? { element: "CMeEt", labelLiteral: true } : {}) })) }));
    return { d, m: byId(d, pasted.m.id) };
  }
  /** An eight-carbon ring with every bond marked aromatic, drawn as a regular octagon except C2,
   *  three pixels right of and below C3's place. */
  async function aromaticEightRing() {
    const pasted = await drawn("C1=CC=CC=CC=C1");
    const d = withMolecule(pasted.d, pasted.m.id, m => ({ ...m,
      bonds: m.bonds.map(({ stereo: _stereo, ...b }) => ({ ...b, order: "aromatic" as const })),
      atoms: m.atoms.map((a, i) => i === 1 ? { ...a, x: OCTAGON[2]![0] + 3, y: OCTAGON[2]![1] + 3 } : { ...a, x: OCTAGON[i]![0], y: OCTAGON[i]![1] }) }));
    return { d, m: byId(d, pasted.m.id) };
  }

  it("refuses a mirrored meso compound whose two centers would both invert, naming both, though its SMILES stays the same", async () => {
    const { d, m } = await mirroredMeso();
    const unguarded = byId(w.cleanUpNativeMolecules2d(d, [m.id]), m.id);
    // The canonical SMILES cannot see it: both centers invert and the meso compound reads the same.
    expect(await written(unguarded)).toBe(await written(m));
    const was = await reading(m), now = await reading(unguarded);
    expect([...was.centers.keys()]).toEqual([1, 6]);
    expect([...now.centers.keys()]).toEqual([1, 6]);
    for (const [index, tag] of now.centers) expect(tag).not.toBe(was.centers.get(index));
    await expectRefused(d, m.id, "it would invert the stereocenter at C2 and invert the stereocenter at C7", "C8H16");
  });

  it("reads an alkene whose other substituents an abbreviation carries: C-C=CMeEt drawn in line keeps CC=C(C)CC", async () => {
    const { d, m } = await abbreviatedAlkene();
    expect((await written(m)).split(" ")[0]).toBe("CC=C(C)CC");
    // On the drawn graph the double bond's far end has no other neighbor; in the export it has two.
    expect(m.bonds.find(b => b.order === "double")!.toAtomId).toBe(m.atoms[2]!.id);
    expect(m.bonds.filter(b => [b.fromAtomId, b.toAtomId].includes(m.atoms[2]!.id))).toHaveLength(1);
    expect((await written(byId(w.cleanUpNativeMolecules2d(d, [m.id]), m.id))).split(" ")[0]).toBe("C/C=C(/C)CC");
    await expectRefused(d, m.id, "it would give its C2=CMeEt3 double bond an E/Z geometry it is not drawn with", "C6H12 with CMeEt");
  });

  it("reads a ring whose aromatic bonds the export writes as Kekule double bonds: the eight-ring keeps C1=C\\C=C\\C=C\\C=C/1", async () => {
    const { d, m } = await aromaticEightRing();
    expect(m.bonds.every(b => b.order === "aromatic")).toBe(true);
    expect((await written(m)).split(" ")[0]).toBe("C1=C\\C=C\\C=C\\C=C/1");
    expect((await written(byId(w.cleanUpNativeMolecules2d(d, [m.id]), m.id))).split(" ")[0]).toBe("C1=C\\C=C/C=C\\C=C/1");
    await expectRefused(d, m.id, "it would reverse the E/Z geometry of its C1=C2 double bond and reverse the E/Z geometry of its C3=C4 double bond", "C8H8");
  });
  it("reads the same molblock as Copy As SMILES, including for drawings without stereo", async () => {
    const nonStereo = [...NON_STEREO, "CC(=O)Oc1ccccc1C(=O)O", "c1ccc2ccccc2c1"];
    const fixtures = [...await Promise.all([...STEREO_SET, ...nonStereo, "C1CCC=CCCC1"]
      .map(async smiles => ({ smiles, m: (await drawn(smiles)).m }))),
      { smiles: "C-C=CMeEt", m: (await abbreviatedAlkene()).m }, { smiles: "aromatic eight-ring", m: (await aromaticEightRing()).m }];
    for (const { smiles, m } of fixtures) {
      let exportedMolblock: string | undefined;
      await moleculeSmiles(m, 0, [], (molblock, options) => {
        exportedMolblock = molblock;
        return computeStructureIdentifiers(molblock, options);
      });
      expect((await reading(m)).molblock, smiles).toBe(exportedMolblock);
      if (!nonStereo.includes(smiles)) continue;
      for (const shift of [0, 1, 2]) {
        const moved = { ...m, atoms: m.atoms.map((a, i) => ({ ...a, x: a.x + ((i * (7 + shift)) % 11) - 5, y: a.y + ((i * (5 + shift)) % 13) - 6 })) };
        const read = await reading(moved);
        expect(read.centers.size + read.doubleBonds.size, smiles).toBe(0);
      }
    }
  }, 120000);
});

// A query bond (order "unknown") cannot be written to SMILES, so the guard cannot read the
// molecule's stereo. It must then keep the molecule as drawn, never fall back to an unguarded
// Clean Up: the stereo the drawing still carries elsewhere would go unchecked.
describe("Clean Up 2D stereo guard with a query bond", () => {
  /** The single bond from a terminal oxygen (a hydroxyl), away from every stereo element. */
  function hydroxylBond(m: MoleculeObject) {
    const degree = new Map<string, number>();
    for (const b of m.bonds) for (const id of [b.fromAtomId, b.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const oxygen = new Set(m.atoms.filter(a => a.element === "O" && degree.get(a.id) === 1).map(a => a.id));
    const bond = m.bonds.find(b => b.order === "single" && !b.display?.bondStyle && (oxygen.has(b.fromAtomId) || oxygen.has(b.toAtomId)));
    if (!bond) throw new Error("No hydroxyl bond to turn into a query bond.");
    return bond;
  }
  const withOrder = (m: MoleculeObject, bondId: string, order: MoleculeObject["bonds"][number]["order"]): MoleculeObject =>
    ({ ...m, bonds: m.bonds.map(b => b.id === bondId ? { ...b, order } : b) });
  /** The document with one hydroxyl bond of the molecule changed to order "unknown". */
  function queried(d: ChemDraftDocument, id: string) {
    const bondId = hydroxylBond(byId(d, id)).id;
    const next = withMolecule(d, id, m => withOrder(m, bondId, "unknown"));
    return { d: next, m: byId(next, id), bondId };
  }

  it("refuses a fallback layout that would change a query bond or an atom's chemistry", async () => {
    const pasted = await drawn("CC(=O)O");
    const { m, bondId } = queried(pasted.d, pasted.m.id);
    const bondChange = withOrder(m, bondId, "single");
    expect(await cleanUpStereoVerdict(m, bondChange, reader)).toEqual({
      reason: "changed", detail: `it would change bond ${bondId} in the unreadable drawing`
    });
    const atom = m.atoms[0]!;
    const atomChange = { ...m, atoms: [{ ...atom, isotope: 13 }, ...m.atoms.slice(1)] };
    expect(await cleanUpStereoVerdict(m, atomChange, reader)).toEqual({
      reason: "changed", detail: `it would change atom ${atom.element}1 (${atom.id}) in the unreadable drawing`
    });
  });

  it.each(["atomStereochemistryByAtomId", "enhancedStereoByAtomId"])("refuses an unreadable drawing with %s", async key => {
    const pasted = await drawn("CC(=O)O");
    const { m } = queried(pasted.d, pasted.m.id);
    const annotated = { ...m, compatibility: { warnings: [], unknown: { [key]: { [m.atoms[0]!.id]: key === "enhancedStereoByAtomId" ? "OR1" : "R" } } } };
    expect(await cleanUpStereoVerdict(annotated, m, reader)).toEqual({ reason: "unchecked", detail: queryUnchecked(m) });
  });

  it("keeps cinnamic acid as drawn when an unrelated bond is a query bond", async () => {
    const pasted = await drawn("O=C(O)/C=C/c1ccccc1");
    const { d, m, bondId } = queried(pasted.d, pasted.m.id);
    expect(m.bonds.some(b => b.order === "unknown")).toBe(true);
    expect(m.bonds.some(b => b.display?.bondStyle === "wedge" || b.display?.bondStyle === "hashed")).toBe(false);
    // Since 1.2.4 the layout keeps this alkene's E/Z (it used to flip it); the query bond alone
    // still means the guard cannot read the stereo, so the drawing is kept.
    const unguarded = byId(w.cleanUpNativeMolecules2d(d, [m.id]), m.id);
    expect(await cleanUpStereoVerdict(withOrder(m, bondId, "single"), withOrder(unguarded, bondId, "single"), reader)).toBeUndefined();

    const { document, skipped } = await guardedCleanUp(d, [m.id]);
    expect(skipped).toEqual([{ objectId: m.id, reason: "unchecked", detail: queryUnchecked(m) }]);
    expect(document).toBe(d);
    expect(coordinates(byId(committed(d, document), m.id))).toBe(coordinates(m));
    // A query bond declines the formula, so the structure is named by its size.
    expect(statusOf(d, [m.id], skipped))
      .toBe("Clean Up skipped the 11-atom structure: the structure checker couldn't read this molecule (unknown-order bond C2-O3).");
  }, 60000);

  it("keeps any E/Z alkene with a query bond as drawn, even one the layout would not flip", async () => {
    for (const smiles of ["C/C=C/C(=O)O", "C/C=C\\C(=O)O", "OC(=O)/C=C/C(=O)O"]) {
      const pasted = await drawn(smiles);
      const { d, m } = queried(scuffed(pasted.d, pasted.m.id), pasted.m.id);
      expect(w.cleanUpNativeMolecules2d(d, [m.id]), `${smiles} has something to clean up`).not.toBe(d);
      const { document, skipped } = await guardedCleanUp(d, [m.id]);
      expect(skipped, smiles).toEqual([{ objectId: m.id, reason: "unchecked", detail: queryUnchecked(m) }]);
      expect(document, smiles).toBe(d);
    }
  }, 60000);

  it("keeps a wedged stereocenter with a query bond as drawn", async () => {
    for (const smiles of ["C[C@H](O)CC(=O)O", "O[C@@H](CC(=O)O)C(=O)O"]) {
      const pasted = await drawn(smiles);
      const { d, m } = queried(scuffed(pasted.d, pasted.m.id), pasted.m.id);
      expect(m.bonds.some(b => b.display?.bondStyle === "wedge" || b.display?.bondStyle === "hashed"), smiles).toBe(true);
      expect(w.cleanUpNativeMolecules2d(d, [m.id]), `${smiles} has something to clean up`).not.toBe(d);
      const { document, skipped } = await guardedCleanUp(d, [m.id]);
      expect(skipped, smiles).toEqual([{ objectId: m.id, reason: "unchecked", detail: queryUnchecked(m) }]);
      expect(document, smiles).toBe(d);
    }
  }, 60000);

  it("cleans the stereo-free query-bond molecule and keeps the stereo-bearing one in a mixed selection", async () => {
    const first = await drawn("O=C(O)/C=C/c1ccccc1");
    const second = await drawn("CCCC(=O)O", first.d, { x: 600, y: 300 });
    const a = queried(second.d, first.m.id);
    const b = queried(scuffed(a.d, second.m.id), second.m.id);
    const d = b.d;
    const { read, counted } = countingReader();
    const { document, skipped } = await guardedCleanUp(d, [a.m.id, b.m.id], counted);
    expect(skipped).toEqual([{ objectId: a.m.id, reason: "unchecked", detail: queryUnchecked(a.m) }]);
    expect(byId(document, a.m.id)).toEqual(a.m);
    expect(coordinates(byId(document, b.m.id))).not.toBe(coordinates(b.m));
    expect(byId(committed(d, document), b.m.id).bonds).toEqual(b.m.bonds);
    expect(read.map(m => m.id)).toEqual([a.m.id, b.m.id]);
  }, 60000);

  it("still honors the commit guard for an internal query bond beside an open double bond", async () => {
    const pasted = await drawn("CCCCC=CC");
    const d = withMolecule(scuffed(pasted.d, pasted.m.id), pasted.m.id, m => ({ ...m, bonds: m.bonds.map((bond, i) =>
      bond.order === "double" ? { ...bond, stereo: "either" as const } : i === 1 ? { ...bond, order: "unknown" as const } : bond) }));
    const { document: next, skipped } = await guardedCleanUp(d, [pasted.m.id]);
    expect(skipped).toEqual([]);
    expect(coordinates(byId(next, pasted.m.id))).not.toBe(coordinates(byId(d, pasted.m.id)));
    const after = preparedForCommit(d, next);
    expect(policyChemistryRefusals(PRESERVE_CHEMISTRY, { before: d, next, after,
      normalize: w.committedNormalForm, markAtoms: w.committedElectronMarkAtoms }, "Clean Up")).toEqual([
      expect.stringMatching(/the stereo perception molfile could not be written.*unknown bond order/)
    ]);
  });
});

/**
 * Redraw a stereo double bond with one substituent in line with it (the way a quick sketch can
 * leave a chain): the drawing then carries no readable E/Z for that bond.
 */
function inLine(m: MoleculeObject, bondId: string): MoleculeObject {
  const bond = m.bonds.find(b => b.id === bondId)!;
  const end = m.atoms.find(a => a.id === bond.fromAtomId)!, other = m.atoms.find(a => a.id === bond.toAtomId)!;
  const substituent = m.bonds.find(b => b.id !== bondId && (b.fromAtomId === end.id || b.toAtomId === end.id))!;
  const movedId = substituent.fromAtomId === end.id ? substituent.toAtomId : substituent.fromAtomId;
  return { ...m, atoms: m.atoms.map(a => a.id === movedId ? { ...a, x: 2 * end.x - other.x, y: 2 * end.y - other.y } : a) };
}

// The engine re-layout Clean Up 2D uses for a molecule with a fused ring system, as MainWindow
// runs it: OpenChemLib first, the RDKit layouts only if that fails its quality gate.
async function loadAlternates() {
  const { createRdkit2DRelayouts } = await import("@chemdraft/rdkit-adapter/depiction");
  return createRdkit2DRelayouts();
}
const engineOptions = (d: ChemDraftDocument, id: string) => ({
  targetBondLengthPx: nativeDrawingStyleFromObjectStyle(byId(d, id).style).bondLengthPx,
  warnings: [] as string[],
  perceiveStereo: ocl.perceiveStereoCentersFromMolfile
});
const unguardedEngineCleanUp = (d: ChemDraftDocument, id: string, relayout: w.NativeMoleculeRelayoutEngine = ocl.relayoutMolfile2D) =>
  w.prepareNativeMoleculeEngineRelayout(d, id, relayout, loadAlternates, engineOptions(d, id));
/** `stereoReader: null` runs the guard with no reader loaded. */
async function guardedEngineCleanUp(d: ChemDraftDocument, id: string, stereoReader: CleanUpStereoReader | null = reader,
  relayout: w.NativeMoleculeRelayoutEngine = ocl.relayoutMolfile2D) {
  const skipped: Skipped = [];
  const options = engineOptions(d, id);
  const document = await w.prepareGuardedCleanUpEngineRelayout(d, id, relayout, loadAlternates, options, { stereoReader: stereoReader ?? undefined, skipped });
  return { document, skipped, warnings: options.warnings };
}

describe("Clean Up 2D stereo guard on the engine re-layout (fused ring systems)", () => {
  // Each carries an E/Z double bond outside its rings; the last two also carry wedged centers.
  const FUSED_ALKENES = ["C/C=C/c1ccc2c(c1)CCC2", "C/C=C\\c1ccc2c(c1)CCC2", "O=C(/C=C/c1ccccc1)c1ccc2ccccc2c1", "OC(=O)/C=C/c1ccc2ccccc2c1",
    "O=C1/C(=C/c2ccccc2)Cc2ccccc21", "O/N=C1/CCCc2ccccc21", "C/C=C/C[C@H]1Cc2ccccc2C1",
    "C/C=C1/CC[C@H]2[C@@H]3CCC4=CC(=O)CC[C@]4(C)[C@H]3CC[C@]12C"];
  const FUSED_STEREO = [...FUSED_ALKENES, "O[C@@H]1C[C@H](/C=C/C)c2ccccc21", "C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]34C)[C@@H]1CC[C@@H]2O",
    "C[C@H](/C=C/[C@H](C)C(C)C)[C@H]1CC[C@H]2[C@@H]3CC=C4C[C@@H](O)CC[C@]4(C)[C@H]3CC[C@]12C"];

  it("keeps a fused molecule whose alkene would come back with an E/Z it was not drawn with", async () => {
    for (const smiles of ["C/C=C/c1ccc2c(c1)CCC2", "O=C(/C=C/c1ccccc1)c1ccc2ccccc2c1", "C/C=C/C[C@H]1Cc2ccccc2C1"]) {
      const pasted = await drawn(smiles);
      const bondId = chainDoubleBond(pasted.m);
      expect(await ezOf(pasted.m, bondId), smiles).toMatch(/^(cis|trans)$/);
      const d = withMolecule(pasted.d, pasted.m.id, m => inLine(m, bondId));
      const m = byId(d, pasted.m.id);
      expect(w.moleculeHasFusedRingSystem(m), smiles).toBe(true);
      expect(await ezOf(m, bondId), `${smiles} is drawn without E/Z`).toBe("either");
      // Without the guard the engine route hands back a definite E or Z: its own read-back is R/S only.
      const unguarded = byId(await unguardedEngineCleanUp(d, m.id), m.id);
      expect(await ezOf(unguarded, bondId), `${smiles} gains E/Z unguarded`).toMatch(/^(cis|trans)$/);

      const { document, skipped } = await guardedEngineCleanUp(d, m.id);
      expect(skipped, smiles).toEqual([{ objectId: m.id, reason: "changed", detail: expect.stringMatching(/^it would give its \S+=\S+ double bond an E\/Z geometry it is not drawn with/) }]);
      expect(document, smiles).toBe(d);
      expect(coordinates(byId(committed(d, document), m.id)), smiles).toBe(coordinates(m));
    }
  }, 120000);

  it("keeps a fused molecule with a query bond as drawn instead of laying out stereo it cannot read", async () => {
    // A query bond away from the stereo: on a ring CH2-CH2 of the indane, and on the steroid's D ring.
    const ringSingle = (m: MoleculeObject) => {
      const degree = new Map<string, number>();
      for (const b of m.bonds) for (const id of [b.fromAtomId, b.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
      const wedged = new Set(m.bonds.filter(b => b.display?.bondStyle).flatMap(b => [b.fromAtomId, b.toAtomId]));
      return [...m.bonds].reverse().find(b => b.order === "single" && !b.display?.bondStyle &&
        degree.get(b.fromAtomId) === 2 && degree.get(b.toAtomId) === 2 && !wedged.has(b.fromAtomId) && !wedged.has(b.toAtomId) &&
        m.atoms.find(a => a.id === b.fromAtomId)!.element === "C" && m.atoms.find(a => a.id === b.toAtomId)!.element === "C")!.id;
    };
    const queried = async (smiles: string) => {
      const pasted = await drawn(smiles);
      const bondId = ringSingle(pasted.m);
      const d = withMolecule(scuffed(pasted.d, pasted.m.id), pasted.m.id, m => ({ ...m, bonds: m.bonds.map(b => b.id === bondId ? { ...b, order: "unknown" as const } : b) }));
      return { d, m: byId(d, pasted.m.id) };
    };

    // E/Z and no wedge: the engine route switches its own read-back off and lays it out unchecked.
    const alkene = await queried("C/C=C/c1ccc2c(c1)CCC2");
    expect(w.moleculeHasFusedRingSystem(alkene.m)).toBe(true);
    expect(alkene.m.bonds.some(b => b.display?.bondStyle === "wedge" || b.display?.bondStyle === "hashed")).toBe(false);
    expect(await unguardedEngineCleanUp(alkene.d, alkene.m.id)).not.toBe(alkene.d);
    const alkeneRelayout = vi.fn(ocl.relayoutMolfile2D);
    const kept = await guardedEngineCleanUp(alkene.d, alkene.m.id, reader, alkeneRelayout);
    expect(kept.skipped).toEqual([{ objectId: alkene.m.id, reason: "unchecked", detail: queryUnchecked(alkene.m) }]);
    expect(kept.document).toBe(alkene.d);
    expect(alkeneRelayout).not.toHaveBeenCalled();

    // Wedges: the engine's own read-back throws, which failed the whole Clean Up command.
    const steroid = await queried("C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]34C)[C@@H]1CC[C@@H]2O");
    expect(steroid.m.bonds.some(b => b.display?.bondStyle === "wedge" || b.display?.bondStyle === "hashed")).toBe(true);
    await expect(unguardedEngineCleanUp(steroid.d, steroid.m.id)).rejects.toThrow(/unknown bond order/);
    const skippedSteroid = await guardedEngineCleanUp(steroid.d, steroid.m.id);
    expect(skippedSteroid.skipped).toEqual([{ objectId: steroid.m.id, reason: "unchecked", detail: queryUnchecked(steroid.m) }]);
    expect(skippedSteroid.document).toBe(steroid.d);

    // No reader at all: a readable fused alkene is kept as drawn, never laid out unchecked.
    const readable = await drawn("C/C=C/c1ccc2c(c1)CCC2");
    const plain = scuffed(readable.d, readable.m.id);
    expect(await unguardedEngineCleanUp(plain, readable.m.id)).not.toBe(plain);
    const noReaderRelayout = vi.fn(ocl.relayoutMolfile2D);
    const noReader = await guardedEngineCleanUp(plain, readable.m.id, null, noReaderRelayout);
    expect(noReader.skipped).toEqual([{ objectId: readable.m.id, reason: "unchecked", detail: CLEAN_UP_STEREO_READER_UNAVAILABLE }]);
    expect(noReader.document).toBe(plain);
    expect(noReaderRelayout).not.toHaveBeenCalled();
  }, 120000);

  it("cleans fused stereo molecules whose stereo reads the same exactly as the unguarded route does", async () => {
    let cleaned = 0;
    for (const smiles of FUSED_STEREO) {
      const pasted = await drawn(smiles);
      const d = scuffed(pasted.d, pasted.m.id);
      const m = byId(d, pasted.m.id);
      expect(w.moleculeHasFusedRingSystem(m), smiles).toBe(true);
      const unguarded = await unguardedEngineCleanUp(d, m.id);
      const { document, skipped } = await guardedEngineCleanUp(d, m.id);
      expect(skipped, smiles).toEqual([]);
      expect(document, smiles).toEqual(unguarded);
      if (document !== d) cleaned++;
      const after = byId(committed(d, document), m.id);
      expect(await written(after), smiles).toBe(await written(m));
    }
    expect(cleaned).toBe(FUSED_STEREO.length);
  }, 180000);

  it("reads both drawings when cleaning a fused molecule without stereo", async () => {
    for (const smiles of ["Cc1ccc2ccccc2c1", "c1ccc2c(c1)CCC2", "O=C1CCCc2ccccc21", "CC(=O)c1ccc2ccccc2c1"]) {
      const pasted = await drawn(smiles);
      const d = scuffed(pasted.d, pasted.m.id);
      const m = byId(d, pasted.m.id);
      const { read, counted } = countingReader();
      const { document, skipped } = await guardedEngineCleanUp(d, m.id, counted);
      expect(read[0], smiles).toBe(m);
      expect(read.at(-1), smiles).toBe(byId(document, m.id));
      expect(skipped, smiles).toEqual([]);
      expect(document, smiles).toEqual(await unguardedEngineCleanUp(d, m.id));
      expect(document, smiles).not.toBe(d);
    }
  }, 120000);
});

// Clean Up Selection (part of a molecule selected) lays out only the selected atoms with the
// unselected ones fixed, and refuses outright when OpenChemLib's canonical code of the result,
// which carries every parity including E/Z and absolute configuration, differs from the drawing's.
// The command also reads the exported stereo before and after (`cleanUpMoleculeSelections2dGuarded`).
// Audit: it never hands back another stereoisomer of the recorded flips.
describe("Clean Up Selection keeps the stereo of the recorded flips", () => {
  const engines = { relayout: ocl.relayoutMolfile2D, assertIdentity: ocl.assertConstrainedLayoutIdentity };
  function neighbors(m: MoleculeObject) {
    const map = new Map<string, Set<string>>(m.atoms.map(a => [a.id, new Set()]));
    for (const b of m.bonds) { map.get(b.fromAtomId)!.add(b.toAtomId); map.get(b.toAtomId)!.add(b.fromAtomId); }
    return map;
  }
  /** The drawn atoms of every stereocenter and stereo double bond the export reads. */
  async function stereoAtoms(m: MoleculeObject): Promise<string[]> {
    const { centers, doubleBonds } = await reading(m);
    return [...centers.keys(), ...[...doubleBonds.keys()].flatMap(key => key.split("-").map(Number))]
      .filter(i => i < m.atoms.length).map(i => m.atoms[i]!.id);
  }
  /** The ring (atoms left after pruning chains), every stereo element with its neighbors, and
   *  every atom with its neighbors. Only partial selections. */
  async function selections(m: MoleculeObject): Promise<string[][]> {
    const near = neighbors(m);
    const ring = new Set(m.atoms.map(a => a.id));
    for (let pruned = true; pruned;) {
      pruned = false;
      for (const id of ring) if ([...near.get(id)!].filter(n => ring.has(n)).length < 2) { ring.delete(id); pruned = true; }
    }
    const stereo = await stereoAtoms(m);
    const around = (ids: readonly string[]) => [...new Set(ids.flatMap(id => [id, ...near.get(id)!]))];
    return [[...ring], around(stereo), ...stereo.map(id => around([id])), ...m.atoms.map(a => around([a.id]))]
      .filter(ids => ids.length > 1 && ids.length < m.atoms.length);
  }
  function moved(m: MoleculeObject, ids: readonly string[]): MoleculeObject {
    const set = new Set(ids);
    return { ...m, atoms: m.atoms.map((a, i) => set.has(a.id) ? { ...a, x: a.x + ((i * 7) % 9) - 4, y: a.y + ((i * 11) % 9) - 4 } : a) };
  }

  it("each partial cleanup keeps every R/S and E/Z or refuses with the drawing untouched", async () => {
    let cleaned = 0, refused = 0;
    for (const smiles of [...CLEAN_UP_BREAKS, ...FIXED_IN_124]) {
      const { m: pasted } = await drawn(smiles);
      for (const ids of await selections(pasted)) {
        for (const m of [pasted, moved(pasted, ids)]) {
          const frozen = JSON.stringify(m);
          let after: MoleculeObject;
          try {
            after = cleanUpMoleculeSelection2d(m, { atomIds: ids, bondIds: [] }, engines);
          } catch (error) {
            expect((error as Error).message, smiles).toMatch(/^Clean Up Selection/);
            refused++;
            continue;
          } finally {
            expect(JSON.stringify(m), smiles).toBe(frozen);
          }
          if (after === m) continue;
          cleaned++;
          expect(await written(after), `${smiles} [${ids.join(",")}]`).toBe(await written(m));
        }
      }
    }
    expect(cleaned).toBeGreaterThan(200);
    console.info(`Clean Up Selection on the recorded flips: ${cleaned} cleaned with the same stereo, ${refused} refused.`);
  }, 240000);

  /** The first atom neighborhood Clean Up Selection lays out without refusing. */
  function pick(m: MoleculeObject) {
    const near = neighbors(m);
    for (const atom of m.atoms) {
      const atomIds = [atom.id, ...near.get(atom.id)!];
      try {
        if (cleanUpMoleculeSelection2d(m, { atomIds, bondIds: [] }, engines) !== m) return { objectId: m.id, atomIds, bondIds: [] };
      } catch {
        // Refused: try the next neighborhood.
      }
    }
    throw new Error(`No selection of ${m.id} cleans.`);
  }
  /** The reading with every double bond reversed: what a reader reports for a layout it refuses. */
  const reversed = (result: Extract<Awaited<ReturnType<CleanUpStereoReader>>, { ok: true }>) => ({ ok: true as const, reading: { ...result.reading,
    smiles: `${result.reading.smiles}!`, doubleBonds: new Map([...result.reading.doubleBonds].map(([k, v]) => [k, v === "cis" ? "trans" : "cis"])) } });

  it("keeps a selection whose exported stereo would change as drawn, and lays out the others", async () => {
    // A reader that reports every layout of the first structure as a reversed double bond: the
    // guarded route must drop that selection and still clean the other one.
    const first = await drawn("C/C=C/c1ccccc1");
    const second = await drawn("CCCC(=O)O", first.d, { x: 600, y: 300 });
    const d = scuffed(scuffed(second.d, first.m.id), second.m.id);
    const selected = [pick(byId(d, first.m.id)), pick(byId(d, second.m.id))];
    const all = await w.cleanUpMoleculeSelections2dGuarded(d, selected, engines, {}, { stereoReader: reader, skipped: [] });
    expect(byId(all, first.m.id)).not.toBe(byId(d, first.m.id));
    expect(byId(all, second.m.id)).not.toBe(byId(d, second.m.id));
    const drawnFirst = byId(d, first.m.id);
    const secondLayouts: MoleculeObject[] = [];
    const suspicious: CleanUpStereoReader = async m => {
      if (m.id === second.m.id && m !== byId(d, second.m.id)) secondLayouts.push(m);
      const result = await reader(m);
      return m.id === first.m.id && m !== drawnFirst && result.ok ? reversed(result) : result;
    };
    const skipped: Skipped = [];
    const guarded = await w.cleanUpMoleculeSelections2dGuarded(d, selected, engines, {}, { stereoReader: suspicious, skipped });
    expect(skipped).toEqual([{ objectId: first.m.id, reason: "changed", detail: "it would reverse the E/Z geometry of its C2=C3 double bond" }]);
    expect(byId(guarded, first.m.id)).toEqual(byId(d, first.m.id));
    expect(byId(guarded, second.m.id)).toEqual(byId(all, second.m.id));
    expect(secondLayouts).toHaveLength(2);
    expect(secondLayouts[1]).toBe(byId(guarded, second.m.id));
  }, 60000);

  it("reads the layout it commits for the selections it keeps after refusing one, and refuses one that changes there", async () => {
    // Two stereo selections, one refused and one accepted. After the refusal the accepted one is
    // laid out again without it; that second layout is what lands, so it must be the one read.
    const first = await drawn("C/C=C/c1ccccc1");
    const second = await drawn("C/C=C/C(=O)O", first.d, { x: 600, y: 300 });
    const d = scuffed(scuffed(second.d, first.m.id), second.m.id);
    const drawnFirst = byId(d, first.m.id), drawnSecond = byId(d, second.m.id);
    const selected = [pick(drawnFirst), pick(drawnSecond)];
    const read: MoleculeObject[] = [];
    const refusesFirst: CleanUpStereoReader = async m => {
      read.push(m);
      const result = await reader(m);
      return m.id === first.m.id && m !== drawnFirst && result.ok ? reversed(result) : result;
    };
    const skipped: Skipped = [];
    const guarded = await w.cleanUpMoleculeSelections2dGuarded(d, selected, engines, {}, { stereoReader: refusesFirst, skipped });
    expect(skipped).toEqual([{ objectId: first.m.id, reason: "changed", detail: "it would reverse the E/Z geometry of its C2=C3 double bond" }]);
    expect(byId(guarded, first.m.id)).toEqual(drawnFirst);
    const landed = byId(guarded, second.m.id);
    expect(landed).not.toEqual(drawnSecond);
    expect(read).toContain(landed);
    expect(await written(byId(committed(d, guarded), second.m.id))).toBe(await written(drawnSecond));

    // The same, but the second layout of the kept selection reads differently from its first: it
    // is refused too, and nothing is laid out.
    const layoutsOfSecond: MoleculeObject[] = [];
    const refusesSecondRelayout: CleanUpStereoReader = async m => {
      const result = await reader(m);
      if (!result.ok) return result;
      if (m.id === second.m.id && m !== drawnSecond && !layoutsOfSecond.includes(m)) layoutsOfSecond.push(m);
      return (m.id === first.m.id && m !== drawnFirst) || layoutsOfSecond.indexOf(m) >= 1 ? reversed(result) : result;
    };
    const skippedBoth: Skipped = [];
    const kept = await w.cleanUpMoleculeSelections2dGuarded(d, selected, engines, {}, { stereoReader: refusesSecondRelayout, skipped: skippedBoth });
    expect(layoutsOfSecond).toHaveLength(2);
    expect(skippedBoth).toEqual([{ objectId: first.m.id, reason: "changed", detail: "it would reverse the E/Z geometry of its C2=C3 double bond" },
      { objectId: second.m.id, reason: "changed", detail: "it would reverse the E/Z geometry of its C2=C3 double bond" }]);
    expect(kept).toBe(d);
  }, 60000);

  it("refuses a drawn-in-line alkene instead of giving it an E/Z, and refuses any query bond", async () => {
    const pasted = await drawn("C/C=C/c1ccccc1");
    const bondId = chainDoubleBond(pasted.m);
    const m = inLine(pasted.m, bondId);
    expect(await ezOf(m, bondId)).toBe("either");
    const bond = m.bonds.find(b => b.id === bondId)!;
    const chain = [...neighbors(m).get(bond.fromAtomId)!, bond.fromAtomId, bond.toAtomId];
    // The layout engine's own identity check refuses it (the status reads "Clean up failed: 2D
    // re-layout unexpectedly changed the molecule's identity."); either way nothing is laid out.
    const frozen = JSON.stringify(m);
    expect(() => cleanUpMoleculeSelection2d(m, { atomIds: chain, bondIds: [] }, engines)).toThrow(/stereochemistry|identity/);
    expect(JSON.stringify(m)).toBe(frozen);

    for (const smiles of ["O=C(O)/C=C/c1ccccc1", "C[C@H](O)c1ccccc1", "C[C@H]1CCCCO1"]) {
      const { m: drawnMolecule } = await drawn(smiles);
      const queryBond = drawnMolecule.bonds.find(b => b.order === "single" && !b.display?.bondStyle)!;
      const queried = { ...drawnMolecule, bonds: drawnMolecule.bonds.map(b => b.id === queryBond.id ? { ...b, order: "unknown" as const } : b) };
      for (const ids of await selections(drawnMolecule)) {
        expect(() => cleanUpMoleculeSelection2d(queried, { atomIds: ids, bondIds: [] }, engines), smiles).toThrow(/unknown bond order/);
      }
    }
  }, 120000);
});
