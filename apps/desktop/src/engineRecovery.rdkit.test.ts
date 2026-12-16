/**
 * The desktop's engine callers after a real engine failure, on the real vendored RDKit with the 8 MB stack.
 *
 * Each forced failure moves the engine's own stack pointer to the bottom of memory, so the next engine
 * call really traps; the engine guard retires that instance and starts a replacement. Clean Up's reader
 * must not keep the failed reading, a Spin 3D stereo reference must build on the same module object
 * afterwards, and SMILES template lookup must swallow a failure (and a 3,001-carbon chain) and leave the
 * engine working for the next molecule.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { insertSmilesMolecule, pastedStructureDepictionFromMolfile, resolveStructureTemplateName } from "@chemdraft/document-workflow-core";
import { inspectClipboardPayload } from "@chemdraft/clipboard-adapter";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting, type RdkitMinimalModule } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  rdkitEngineInstanceKey,
  rdkitEngineRawModuleForTesting
} from "../../../packages/rdkit-adapter/src/engineGuard";
import { rdkitEngineStackForTesting } from "../../../packages/rdkit-adapter/src/engineStack";
import { CLEAN_UP_STEREO_ENGINE_FAILED, loadCleanUpStereoReader, type CleanUpStereoReader } from "./cleanUpStereoGuard";
import { SMILES_PASTE_OPTIONS, createPhase4Document, normalizeCommittedDocument } from "./documentWorkflow";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";
import { templateForSmiles } from "./structureTemplateInsertion";
import { applyClipboardPastePayload } from "./testSupport/molPasteUnderTest";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
vi.setConfig({ testTimeout: 60_000 });

let consoleError: ReturnType<typeof vi.spyOn>;
beforeAll(() => installNodeRdkitModuleLoader());
beforeEach(() => {
  // The guard writes each retired instance's raw error to the console.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => consoleError.mockRestore();
});
afterAll(() => resetRdkitForTesting());

/** Makes the engine's next call really trap: its stack pointer goes to the bottom of memory. */
function trapNextEngineCall(front: RdkitMinimalModule): void {
  const raw = rdkitEngineRawModuleForTesting(front);
  const stack = raw && rdkitEngineStackForTesting(raw);
  if (!stack) throw new Error("no moved stack recorded for the current engine instance");
  stack.pointer.value = 64;
}

function expectHealthy(rdkit: RdkitMinimalModule): void {
  const mol = rdkit.get_mol("Cc1ccccc1");
  expect(mol).not.toBeNull();
  try { expect(mol!.get_smiles?.()).toBe("Cc1ccccc1"); } finally { mol!.delete(); }
}

/** The desktop SMILES paste of a structure, as Clean Up and Spin 3D receive it. */
async function pasted(smiles: string): Promise<MoleculeObject> {
  const depiction = pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile(smiles));
  const document: ChemDraftDocument = normalizeCommittedDocument(
    insertSmilesMolecule(createPhase4Document("engine recovery"), { x: 300, y: 300 }, depiction, smiles, SMILES_PASTE_OPTIONS));
  const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error(`no molecule pasted for ${smiles}`);
  return molecule;
}

describe("after a real engine failure", () => {
  it("Clean Up reads a chiral molecule again instead of keeping the failed reading", async () => {
    const reader: CleanUpStereoReader | undefined = await loadCleanUpStereoReader();
    expect(reader).toBeDefined();
    const alanine = await pasted("C[C@H](N)C(=O)O");
    const front = await ensureRdkit();
    const before = rdkitEngineInstanceKey(front);

    trapNextEngineCall(front);
    const failed = await reader!(alanine);
    expect(failed).toEqual({ ok: false, detail: CLEAN_UP_STEREO_ENGINE_FAILED, engineFailure: true });
    expect(CLEAN_UP_STEREO_ENGINE_FAILED).not.toMatch(/WebAssembly|call_indirect|out of bounds|table index|\[object/i);

    await ensureRdkit();
    expect(rdkitEngineInstanceKey(front)).not.toBe(before);
    const read = await reader!(alanine);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.reading.smiles).toBe("C[C@H](N)C(=O)O");
    expect([...read.reading.centers.keys()]).toEqual([1]);
    // A good reading is kept, as before.
    expect(await reader!(alanine)).toBe(read);
  });

  it("a Spin 3D stereo reference builds on the module object captured before the failure", async () => {
    const captured = await ensureRdkit(); // what Spin 3D keeps for its synchronous checks
    const before = rdkitEngineInstanceKey(captured);
    trapNextEngineCall(captured);
    expect(() => captured.get_mol("C")).toThrow(RdkitEngineFailureError);

    await ensureRdkit();
    expect(rdkitEngineInstanceKey(captured)).not.toBe(before);
    const butenol = await pasted("C/C=C/[C@@H](O)CC");
    const reference = new Spin3dStereoReference(captured, butenol);
    expect(reference.specifiedDoubleBondIds.size).toBe(1);
    expect(reference.checkIdentity(butenol)).toBeUndefined();
    expectHealthy(captured);
  });

  it("template lookup of a 3,001-carbon SMILES and of a failing engine leaves the engine working", async () => {
    const template = resolveStructureTemplateName("beta-cyclodextrin")!;
    const front = await ensureRdkit();

    await expect(templateForSmiles("C".repeat(3001))).resolves.toBeUndefined();
    expectHealthy(await ensureRdkit());
    expect((await templateForSmiles(template.smiles))?.id).toBe(template.id);

    // A failure inside the lookup is swallowed: the paste goes on without a template.
    const before = rdkitEngineInstanceKey(front);
    trapNextEngineCall(front);
    await expect(templateForSmiles(template.smiles)).resolves.toBeUndefined();
    expect(rdkitEngineInstanceKey(await ensureRdkit())).not.toBe(before);
    // The next molecule is looked up on the replacement.
    expect((await templateForSmiles(template.smiles))?.id).toBe(template.id);
    expectHealthy(front);
  });

  it("a 3D MOL paste reports an engine failure in plain words, not as a fault of the pasted structure", async () => {
    // A stereocentre drawn with depth: the paste checks it with the engine before drawing it flat.
    const row = (x: number, y: number, z: number, element: string) =>
      `${[x, y, z].map(value => value.toFixed(4).padStart(10)).join("")} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;
    const block = ["Depth", "  ChemDraft         3D", "", "  5  4  0  0  0  0  0  0  0  0999 V2000",
      row(0, 0, 0, "C"), row(1, 0, 0, "F"), row(-0.5, 0.866, 0, "Cl"), row(-0.5, -0.866, 0, "Br"), row(0.3, 0.25, 1, "I"),
      ...[[1, 2], [1, 3], [1, 4], [1, 5]].map(([a, b]) => `${String(a).padStart(3)}${String(b).padStart(3)}  1  0  0  0  0`),
      "M  END", ""].join("\n");
    const paste = () => applyClipboardPastePayload(createPhase4Document("3D MOL paste"),
      inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text: block }] }), { x: 300, y: 250 });
    const pastedStatus = "Pasted editable MOL V2000 structure";
    await vi.waitFor(() => expect(paste().status).toBe(pastedStatus), { timeout: 30_000 });

    const front = await ensureRdkit();
    trapNextEngineCall(front);
    const failed = paste();
    expect(failed.status).toBe(`3D MOL paste stopped: ${RDKIT_ENGINE_FAILURE_MESSAGE}`);
    expect(failed.status).not.toMatch(/refused|does not match|cannot be verified|WebAssembly|out of bounds|unreachable/i);
    expect(failed.selectedObjectId).toBeUndefined();

    // The replacement engine checks the same block as before.
    await ensureRdkit();
    expect(paste().status).toBe(pastedStatus);
  });
});
