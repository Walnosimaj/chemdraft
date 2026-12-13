// The stereo transcript through the module host, judged by the window's own stereo check: every
// coordinate frame the module returns is accepted or rejected exactly as the same frame of each
// release native's golden. Stereo is never compared through a coordinate tolerance here: each frame
// is judged by Spin3dStereoReference.checkGeometry, as MainWindow judges it, and the verdicts must
// be identical, frame by frame.
import { parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import type { Engine3DCoordinate, Engine3DCreateSessionRequest } from "@chemdraft/engine3d-api";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "../documentWorkflow";
import { engine3dCoordsInAtomOrder, type Engine3dSidecarSessionOutput } from "../engine3dSidecar";
import { Spin3dStereoReference } from "../interaction/spin3dStereo";
import { createEngine3dModuleTransport } from "./engine3dModuleHost";
import { createEngine3dNodeWorkerFactory } from "./engine3dNodeWorker";

const conformance = await import(new URL("../../../../scripts/engine3d-conformance-lib.mjs", import.meta.url).href);
const { RELEASE_NATIVES, readGolden, readInputLines, stdoutLines } = conformance as {
  RELEASE_NATIVES: readonly string[];
  readGolden(triple: string, name: string): { stdout: string } | undefined;
  readInputLines(input: string): string[];
  stdoutLines(stdout: string): string[];
};

type Message = {
  type?: string;
  eventType?: string;
  requestId?: string;
  coords3dByAtomId?: Record<string, Engine3DCoordinate>;
};

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Every line the module returns for the transcript's requests, sent one at a time through the host. */
async function runThroughModuleHost(lines: readonly string[]): Promise<string[]> {
  const transport = createEngine3dModuleTransport({ workerFactory: createEngine3dNodeWorkerFactory(), log: () => {} });
  const returned: string[] = [];
  let lastSeq = 0;
  const take = (output: Engine3dSidecarSessionOutput) => {
    expect(output.exited, output.stderr).toBe(false);
    if (output.seq !== undefined) lastSeq = Math.max(lastSeq, output.seq);
    returned.push(...output.stdoutLines);
  };
  const until = async (handle: Parameters<typeof transport.poll>[0], seq: number) => {
    while (lastSeq < seq) {
      await sleep(5);
      take(await transport.poll(handle));
    }
  };
  const { handle, output } = await transport.start([], {});
  take(output);
  await until(handle, 1);
  for (const [index, line] of lines.entries()) {
    take(await transport.send(handle, [line]));
    await until(handle, index + 2);
  }
  await transport.stop(handle);
  return returned;
}

describe("the stereo transcript on the module, judged by the window's stereo check", () => {
  it("accepts and rejects every frame exactly as each release native's golden", { timeout: 120_000 }, async () => {
    const lines = readInputLines("stereo");
    const create = JSON.parse(lines[0]) as Engine3DCreateSessionRequest;
    expect(create.type).toBe("createSession");
    const { molfile, atomIdByMolfileIndex } = create.input;

    // The drawing must be the molfile's atoms in the molfile's order: atom i is molfile index i.
    const drawn = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, molfile, "molfile-v2000");
    const molecule = getSelectedMolecule(drawn);
    const molfileElements = parseMolfileGraph(molfile).atoms.map(atom => atom.element);
    const follows = molecule !== undefined &&
      molecule.atoms.length === molfileElements.length &&
      molfileElements.length === atomIdByMolfileIndex.length &&
      molecule.atoms.every((atom, index) => atom.element === molfileElements[index]);
    if (!follows) throw new Error("stereo transcript drawing does not follow the molfile's atom order");

    const reference = new Spin3dStereoReference(await ensureRdkit(), molecule!);
    // As MainWindow.tsx wires the check: coordinates in atom order, unmapped coordinates rejected.
    const verdicts = (stdout: readonly string[]) => stdout
      .map(line => JSON.parse(line) as Message)
      .filter(message => message.type === "event" &&
        (message.eventType === "ready" || message.eventType === "coordinatesChanged") &&
        message.coords3dByAtomId !== undefined)
      .map(message => {
        const c = engine3dCoordsInAtomOrder(atomIdByMolfileIndex, message.coords3dByAtomId!);
        return { requestId: message.requestId, accepted: c !== undefined && reference.checkGeometry(c, true) === undefined };
      });

    const moduleVerdicts = verdicts(await runThroughModuleHost(lines));
    for (const triple of RELEASE_NATIVES) {
      const golden = readGolden(triple, "stereo");
      expect(golden, `no stereo golden for ${triple}`).toBeDefined();
      const goldenVerdicts = verdicts(stdoutLines(golden!.stdout));
      expect(goldenVerdicts.some(verdict => !verdict.accepted), `${triple}: the stereo golden has no frame the check rejects`).toBe(true);
      expect(moduleVerdicts, `module vs ${triple}`).toEqual(goldenVerdicts);
    }
  });
});
