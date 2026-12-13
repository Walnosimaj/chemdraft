// @vitest-environment node
// The app's engine3d worker load path (avogadro3dWasmLoader.ts) on the vendored glue: a module that
// fails to load rejects the load once and reaches the app as an ordinary engine error, and the
// glue's detached ready promise never escapes as an unhandled rejection.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAvogadro3dSession,
  type Avogadro3dModule,
  type Avogadro3dModuleFactory,
  type Avogadro3dModuleFactoryOptions
} from "@chemdraft/avogadro3d-adapter";
import {
  createDefaultEngine3dTransport,
  createEngine3dSessionInputFromMolecule,
  openEngine3dWorkspaceSession,
  setEngine3dTransportForTesting
} from "../engine3dSidecar";
import { loadAvogadro3dModule, type Avogadro3dLoadHooks } from "./avogadro3dModuleLoad";
import { createEngine3dNodeWorkerFactory } from "./engine3dNodeWorker";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const vendor = fileURLToPath(new URL("../../../../packages/avogadro3d-adapter/vendor/", import.meta.url));
const vendoredWasm = new Uint8Array(readFileSync(`${vendor}avogadro3d.wasm`));
// Test-only: the glue evaluated as the adapter's Node loader evaluates it. The app imports it as a
// module (avogadro3dGlueModule.ts); the factory below calls it exactly as avogadro3dWasmLoader.ts does.
const initAvogadro3dModule = new Function("require", "__dirname", `${readFileSync(`${vendor}avogadro3d.js`, "utf8")}\n;return initAvogadro3dModule;`)(
  createRequire(import.meta.url), vendor
) as (options: Avogadro3dModuleFactoryOptions & Partial<Avogadro3dLoadHooks>) => Promise<Avogadro3dModule>;

/** avogadro3dWasmLoader.ts's factory with `wasm` in place of the fetched bytes. */
function factoryFor(wasm: Uint8Array): Avogadro3dModuleFactory {
  return async (options = {}) => loadAvogadro3dModule(wasm, hooks => initAvogadro3dModule({
    ...options,
    ...hooks,
    wasmBinary: wasm,
    locateFile: (file: string) => file
  }));
}

const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
/** Type 0: a function of no arguments and no results. */
const voidType = [0x01, 0x04, 0x01, 0x60, 0x00, 0x00];
/** A module importing function `a`.`name` of type 0. */
const importing = (name: string) => [0x02, 6 + name.length, 0x01, 0x01, 0x61, name.length, ...[...name].map(c => c.charCodeAt(0)), 0x00, 0x00];

/**
 * Modules that fail at each stage of the load. Each, given to the glue without the hooks, rejects
 * the glue's ready promise where nothing awaits it.
 */
const BAD_MODULES: [string, Uint8Array][] = [
  ["bytes that are not WebAssembly", new TextEncoder().encode("not a WebAssembly module")],
  // The glue's imports are {a: {...}}; "zz" is not one of them.
  ["a module whose import the glue does not supply", new Uint8Array([...header, ...voidType, ...importing("zz")])],
  ["a module without the glue's exports", new Uint8Array(header)],
  // a.l is the glue's __abort_js: the start function aborts while the module instantiates.
  ["a module that aborts as it starts", new Uint8Array([...header, ...voidType, ...importing("l"), 0x08, 0x01, 0x00])]
];

/** Runs `run`, then lets every queued task run, and returns each rejection nothing handled meanwhile. */
async function unhandledRejectionsDuring(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => {
    seen.push(reason);
  };
  process.on("unhandledRejection", listener);
  try {
    await run();
    for (let tick = 0; tick < 5; tick += 1) await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    process.off("unhandledRejection", listener);
  }
  return seen;
}

afterEach(() => {
  setEngine3dTransportForTesting();
});

describe("loading the Interactive 3D module in the engine3d worker", () => {
  it("loads the vendored module through the hooks, and a session answers createSession", async () => {
    const session = await createAvogadro3dSession(factoryFor(vendoredWasm));
    try {
      const lines = session.handle(JSON.stringify({
        protocolVersion: 2, requestId: "r1", sessionId: "s1", type: "createSession",
        input: createEngine3dSessionInputFromMolecule(ethanol)
      })).map(line => JSON.parse(line) as { type: string; ok?: boolean; eventType?: string });
      expect(lines.some(line => line.type === "response" && line.ok === true)).toBe(true);
      expect(lines.some(line => line.type === "event" && line.eventType === "ready")).toBe(true);
    } finally {
      session.dispose();
    }
  });

  it.each(BAD_MODULES)("rejects the load of %s once, with no unhandled rejection", async (_name, wasm) => {
    let failure: unknown;
    const unhandled = await unhandledRejectionsDuring(async () => {
      failure = await createAvogadro3dSession(factoryFor(wasm)).then(() => undefined, (error: unknown) => error);
    });
    expect(failure).toBeInstanceOf(Error);
    expect(unhandled).toEqual([]);
  });

  it.each(BAD_MODULES)("ends a session on %s with the ordinary start failure, with no unhandled rejection", async (_name, wasm) => {
    const terminated: number[] = [];
    const nodeWorker = createEngine3dNodeWorkerFactory({ createSession: env => createAvogadro3dSession(factoryFor(wasm), env) });
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(() => {
      const worker = nodeWorker();
      const terminate = worker.terminate.bind(worker);
      worker.terminate = () => {
        terminated.push(1);
        terminate();
      };
      return worker;
    }));
    let failure: unknown;
    const unhandled = await unhandledRejectionsDuring(async () => {
      failure = await openEngine3dWorkspaceSession({ input: createEngine3dSessionInputFromMolecule(ethanol), checkStereo: () => undefined })
        .then(() => undefined, (error: unknown) => error);
    });
    expect((failure as Error).message).toBe("Interactive 3D sidecar failed to start: the sidecar process exited before sending coordinates");
    expect(terminated).toHaveLength(1);
    expect(unhandled).toEqual([]);
  });
});

const ethanol = {
  id: "mol_ethanol", type: "molecule" as const, x: 0, y: 0, width: 52, height: 15, rotation: 0, style: {},
  structureFormat: "molfile-v2000" as const, structure: "",
  atoms: [
    { id: "c1", element: "C", x: 0, y: 15, formalCharge: 0 },
    { id: "c2", element: "C", x: 26, y: 0, formalCharge: 0 },
    { id: "o3", element: "O", x: 52, y: 15, formalCharge: 0 }
  ],
  bonds: [
    { id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" as const },
    { id: "b2", fromAtomId: "c2", toAtomId: "o3", order: "single" as const }
  ],
  superatoms: [],
  rGroups: []
};
