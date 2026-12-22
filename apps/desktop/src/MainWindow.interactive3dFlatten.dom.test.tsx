// @vitest-environment jsdom
// Interactive 3D in the real window, answered by each release native's committed golden output: a
// pull, its settle and the flatten keep the structure, and the flatten consumes exactly the last
// frame the window's stereo check accepted. The natives are not compared with each other here (the
// window's requests are not the golden's); the contract suite compares them on identical inputs.
// The replay answers the window's n-th request of each type with the golden's n-th of that type, so
// where the window's guard departs from the golden's script (the stereo row) the test pins where.
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import { Engine3DProtocolVersion, type Engine3DCoordinate, type Engine3DCreateSessionRequest } from "@chemdraft/engine3d-api";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { writeClipboardText } from "./clipboard";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule,
  spin3dModelCoordsForMolecule, validSpin3dModelFor } from "./documentWorkflow";
import { createNodeAvogadro3dSession } from "@chemdraft/avogadro3d-adapter/node";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { createEngine3dModuleTransport } from "./engine3dWasm/engine3dModuleHost";
import { createEngine3dNodeWorkerFactory } from "./engine3dWasm/engine3dNodeWorker";
import type { Engine3dWorkerRequest, Engine3dWorkerResponse } from "./engine3dWasm/engine3dWorkerCore";
import { engine3dCoordsInAtomOrder, setEngine3dTransportForTesting, type Engine3dSessionHandle,
  type Engine3dSidecarSessionOutput, type Engine3dTransport } from "./engine3dSidecar";
import { createEngine3dReplayTransport, readEngine3dGolden, type Engine3dReplayFrame } from "./engine3dReplayTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { serializeSpin3dMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./clipboard", async original => ({ ...await original<typeof import("./clipboard")>(), writeClipboardText: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
// jsdom rewrites import.meta.url to HTTP, so the adapter's Node loader cannot find its vendored
// files here. The same glue and the same wasm bytes, read by filesystem path (as rdkitIdentity.ts
// reads RDKit's); everything else is the real adapter. Both the module worker and the Node replay
// below load the module through this one loader.
vi.mock("@chemdraft/avogadro3d-adapter/node", async () => {
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { resolve } = await import("node:path");
  const adapter = await import("@chemdraft/avogadro3d-adapter");
  type Factory = Parameters<typeof adapter.createAvogadro3dSession>[0];
  let cached: Factory | undefined;
  const nodeAvogadro3dModuleFactory = (): Factory => {
    if (cached) return cached;
    const vendor = resolve("packages/avogadro3d-adapter/vendor");
    const glue = resolve(vendor, "avogadro3d.js");
    const wasm = resolve(vendor, "avogadro3d.wasm");
    const wasmBinary = new Uint8Array(readFileSync(wasm));
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initAvogadro3dModule;`)(
      createRequire(glue), vendor
    ) as (options?: Record<string, unknown>) => ReturnType<Factory>;
    cached = ((options = {}) => factory({ ...options, locateFile: () => wasm, wasmBinary })) as Factory;
    return cached;
  };
  return {
    nodeAvogadro3dModuleFactory,
    createNodeAvogadro3dSession: (switches: Parameters<typeof adapter.createAvogadro3dSession>[1] = {}) =>
      adapter.createAvogadro3dSession(nodeAvogadro3dModuleFactory(), switches)
  };
});
// The mocked invoke stands in for the desktop shell's status, so keep Interactive 3D as the desktop
// build does; jsdom alone looks like the browser build (sessionUnavailableCommands.ts).
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

/** The helpers ChemDraft ships. A later package adds the WebAssembly module here. */
export const RELEASE_NATIVES = ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc"] as const;
const TRANSCRIPTS = ["structure43", "stereo"] as const;

/**
 * The stereo golden's first gesture pulls atom_3 through its stereocentre: the window's check rejects
 * the frame answering req_drag_5 on every release native, and accepts every frame before it.
 */
const STEREO_FIRST_REJECTED = "req_drag_5";
/**
 * What the window sends against the stereo golden. The move after the rejection reseeds right there
 * (createSession, then beginDrag again) before it sends its own updateDrag; that sixth updateDrag is
 * answered by the golden's sixth, req_drag_6, from the golden's unreseeded pull, so the guard rejects
 * it too and blocks the tug: no further updateDrag. The release then restarts the session from the
 * last valid frame before it ends the drag, but the golden has no third createSession: the replay
 * refuses it, so no endDrag goes out. The golden's own post-reseed gesture (req_drag_reseed,
 * req_end_2) cannot be reached for the same reason.
 */
const STEREO_WINDOW_REQUESTS = ["req_1", "req_begin", "req_drag_1", "req_drag_2", "req_drag_3", "req_drag_4", "req_drag_5",
  "req_reseed", "req_begin_2", "req_drag_6", "req_dispose"];

/**
 * Atoms the test annotates in each golden's molfile before drawing it, by molfile index from 1: an
 * isotope (`M  ISO`) and a doublet radical (`M  RAD` 2), so that losing either in the flatten fails.
 * The goldens' own molfiles carry neither. Neither annotation adds a stereocentre (an 18O on a carbonyl
 * or on the stereocentre's hydroxyl, a radical on a terminal carbon), so the window's stereo check
 * judges the native's frames as it does for the bare molfile; the replay maps atoms by molfile index,
 * so the native's frames still answer the annotated molecule.
 */
const ANNOTATIONS: Record<(typeof TRANSCRIPTS)[number], { isotope: [number, number]; radical: number }> = {
  structure43: { isotope: [31, 18], radical: 1 },
  stereo: { isotope: [3, 18], radical: 8 }
};

function annotated(molfile: string, { isotope, radical }: { isotope: [number, number]; radical: number }): string {
  const field = (value: number) => String(value).padStart(4);
  const lines = [`M  ISO  1${field(isotope[0])}${field(isotope[1])}`, `M  RAD  1${field(radical)}${field(2)}`];
  expect(molfile).toContain("M  END");
  return molfile.replace("M  END", `${lines.join("\n")}\nM  END`);
}

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
/** Every wait below is for an outcome, never for time; a loaded machine only makes it take longer. */
const WaitTimeoutMs = 10_000;

/**
 * Wait for an outcome with the window's timers running inside act: the replies the app's 80 ms polls
 * fetch, and the renders they cause, land in an act scope and are flushed before each check.
 */
async function eventually(check: () => void): Promise<void> {
  const deadline = Date.now() + WaitTimeoutMs;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
}
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const orientation = quatFromAxisAngle([1, 0, 0], 0);

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function pointer(target: Element, type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

function graphOf(molecule: MoleculeObject) {
  return {
    atoms: molecule.atoms.map(atom => ({
      id: atom.id, element: atom.element, formalCharge: atom.formalCharge ?? 0, isotope: atom.isotope, radicals: atom.markRadicals ?? 0
    })),
    bonds: molecule.bonds.map(bond => ({ id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order }))
  };
}

/** A V2000 molfile's per-atom property block (`M  CHG`, `M  ISO`, `M  RAD`), by molfile index from 0. */
function molfileAtomProperty(molfile: string, tag: "CHG" | "ISO" | "RAD"): Map<number, number> {
  const values = new Map<number, number>();
  for (const line of molfile.split("\n").filter(text => text.startsWith(`M  ${tag}`))) {
    const fields = line.trim().split(/\s+/).slice(3).map(Number);
    for (let i = 0; i + 1 < fields.length; i += 2) values.set(fields[i] - 1, fields[i + 1]);
  }
  return values;
}

/**
 * Whether one session's requests, in order, leave a drag the engine began without its endDrag: the
 * last beginDrag has no endDrag after it. A session that is still open owes that endDrag.
 */
function holdsADrag(types: readonly (string | undefined)[]): boolean {
  return types.lastIndexOf("beginDrag") > types.lastIndexOf("endDrag");
}

describe("Interactive 3D flatten against the release natives' goldens", () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    vi.mocked(writeClipboardText).mockReset().mockResolvedValue(true);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    Element.prototype.setPointerCapture = captureMethods.set;
    Element.prototype.releasePointerCapture = captureMethods.release;
    Element.prototype.hasPointerCapture = captureMethods.has;
    vi.unstubAllGlobals();
    setEngine3dTransportForTesting();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const page = () => container.querySelector<HTMLElement>(".page")!;
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function copySmiles(): Promise<string> {
    vi.mocked(writeClipboardText).mockClear();
    await command("clipboard.copyAs.smiles");
    await eventually(() => expect(writeClipboardText).toHaveBeenCalledOnce());
    return vi.mocked(writeClipboardText).mock.calls[0][0];
  }

  describe.each(TRANSCRIPTS)("%s", transcript => {
    it.each(RELEASE_NATIVES)("%s: the pull, settle and flatten keep the structure and consume the last accepted frame", async platform => {
      const golden = readEngine3dGolden(platform, transcript);
      const create = golden.requests[0].request as Engine3DCreateSessionRequest;
      expect(create.type).toBe("createSession");
      const { atomIdByMolfileIndex: goldenIds, coords3dByAtomId: goldenSeed } = create.input;
      expect(create.input.molfile).not.toMatch(/^M {2}(ISO|RAD)/m);
      const molfile = annotated(create.input.molfile, ANNOTATIONS[transcript]);

      const drawn = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, molfile, "molfile-v2000");
      const drawnMolecule = getSelectedMolecule(drawn)!;
      // The document's atoms are the molfile's, in its order: molfile index i is atom i on both sides.
      expect(drawnMolecule.atoms.map(atom => atom.element)).toEqual(parseMolfileGraph(molfile).atoms.map(atom => atom.element));
      expect(drawnMolecule.atoms).toHaveLength(goldenIds.length);
      const ids = drawnMolecule.atoms.map(atom => atom.id);
      const seed = Float64Array.from(goldenIds.flatMap(id => {
        const point = goldenSeed![id];
        return [point.x, point.y, point.z];
      }));
      const initial = attachSpin3dModelFromConformer(drawn, drawnMolecule.id, { coords3d: seed, orientation });
      const molecule = getSelectedMolecule(initial)!;
      const original = graphOf(molecule);
      // The drawn molecule carries the annotations the flatten must keep.
      const { isotope: [isotopeAtom, mass], radical: radicalAtom } = ANNOTATIONS[transcript];
      expect(molecule.atoms.map(atom => atom.isotope ?? 0).flatMap((value, i) => value ? [[i + 1, value]] : []))
        .toEqual([[isotopeAtom, mass]]);
      expect(molecule.atoms.map(atom => atom.markRadicals ?? 0).flatMap((value, i) => value ? [[i + 1, value]] : []))
        .toEqual([[radicalAtom, 1]]);

      // The window's own check, as MainWindow.tsx wires it: unmapped coordinates are rejected.
      const reference = new Spin3dStereoReference(await ensureRdkit(), molecule);
      const checks = new WeakMap<Engine3dReplayFrame, boolean>();
      /** Each frame is checked once, when first asked about; later questions read the verdict. */
      const accepts = (frame: Engine3dReplayFrame) => {
        let verdict = checks.get(frame);
        if (verdict === undefined) {
          const ordered = engine3dCoordsInAtomOrder(ids, frame.coords3dByAtomId);
          verdict = ordered ? reference.checkGeometry(ordered, true) === undefined : false;
          checks.set(frame, verdict);
        }
        return verdict;
      };

      await act(async () => root.render(createElement(MainWindow, {
        initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
        initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
      })));
      page().getBoundingClientRect = () => rectFor(initial);
      const smilesBefore = await copySmiles();
      // The SMILES states both annotations, so the round trip below would catch their loss as well.
      expect(smilesBefore).toContain(`[${mass}O`);
      expect(smilesBefore).toContain("[CH2]");

      const replay = createEngine3dReplayTransport(golden);
      /** The type of each request the replay refused: one the golden has no answer for. */
      const refused: string[] = [];
      setEngine3dTransportForTesting({
        ...replay,
        send: async (handle, lines) => {
          try {
            return await replay.send(handle, lines);
          } catch (error) {
            refused.push(...lines.map(line => (JSON.parse(line) as { type: string }).type));
            throw error;
          }
        }
      });
      await command("structure.openInteractive3d");
      await eventually(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
      const svg = overlay()!;
      expect(svg).toBeTruthy();
      svg.getBoundingClientRect = () => rectFor(initial);

      const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
      const placement = {
        centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
        centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
        scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
      };
      // The golden's gestures, each a beginDrag, its updateDrags and an endDrag on one atom.
      const gestures: { atomIndex: number; updates: number }[] = [];
      for (const { request } of golden.requests) {
        if (request.type === "beginDrag") gestures.push({ atomIndex: goldenIds.indexOf(request.atomId), updates: 0 });
        if (request.type === "updateDrag") gestures[gestures.length - 1].updates += 1;
      }
      expect(gestures.length).toBeGreaterThan(0);
      const rejected = () => replay.frames.filter(frame => !accepts(frame));
      /** Whether a frame answered since `from` (an index into replay.frames) was rejected: only new frames are checked. */
      const rejectedSince = (from: number) => replay.frames.slice(from).some(frame => !accepts(frame));
      const settled = async () => {
        // The release shows "settling" at once; the window shows "ready" again once it has published the release.
        expect(status()).not.toContain(interactive3dPhaseLabel("pulling"));
        await eventually(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
      };

      // Each move sends one updateDrag, answered before the next move; the loop stops at the first
      // frame the window's check rejects, with the pointer still down.
      let held: { gesture: number; moves: number; grab: { sx: number; sy: number } } | undefined;
      gestureLoop: for (const [gesture, { atomIndex, updates }] of gestures.entries()) {
        expect(atomIndex).toBeGreaterThanOrEqual(0);
        // Press where the window draws the dragged atom: in the last frame its check accepted.
        const shown = replay.frames.filter(accepts).at(-1);
        const shownCoords = shown ? engine3dCoordsInAtomOrder(ids, shown.coords3dByAtomId)! : seed;
        const grab = projectSpin(shownCoords, pairs, orientation, placement).atoms[atomIndex];
        await act(async () => pointer(svg, "pointerdown", grab.sx, grab.sy));
        await eventually(() => expect(replay.answered("beginDrag")).toBe(gesture + 1));
        const sent = replay.answered("updateDrag");
        for (let moves = 1; moves <= updates; moves += 1) {
          const seen = replay.frames.length;
          await act(async () => pointer(svg, "pointermove", grab.sx + 3 * moves, grab.sy - 4 * moves));
          await eventually(() => expect(replay.answered("updateDrag")).toBe(sent + moves));
          if (rejectedSince(seen)) {
            held = { gesture, moves, grab };
            break gestureLoop;
          }
        }
        await act(async () => pointer(svg, "pointerup", grab.sx + 3 * updates, grab.sy - 4 * updates));
        await eventually(() => expect(replay.answered("endDrag")).toBe(gesture + 1));
        await settled();
        // One updateDrag per move: the endDrag went out after every update the moves queued.
        expect(replay.answered("updateDrag")).toBe(sent + updates);
        expect(replay.answered("dispose"), replay.log.join("\n")).toBe(0);
      }

      if (transcript === "structure43") {
        expect(held).toBeUndefined();
        expect(rejected()).toEqual([]);
        expect(replay.answered("createSession")).toBe(1);
      } else {
        // The guard rejected exactly the frame answering the window's fifth updateDrag, req_drag_5,
        // and nothing went out after it while the pointer stayed still.
        expect(held).toMatchObject({ gesture: 0, moves: 5 });
        expect(rejected().map(frame => [frame.type, frame.ordinal, frame.goldenRequestId]))
          .toEqual([["updateDrag", 5, STEREO_FIRST_REJECTED]]);
        const atRejection = replay.exchanges.length;
        expect(replay.exchanges.at(-1)).toMatchObject({ type: "updateDrag", ordinal: 5, golden: { requestId: STEREO_FIRST_REJECTED } });
        const lastValid = replay.frames.filter(accepts).at(-1)!;
        expect(lastValid.goldenRequestId).toBe("req_drag_4");

        // The next move reseeds right there, from the last valid frame, then sends its own updateDrag.
        const { grab } = held!;
        await act(async () => pointer(svg, "pointermove", grab.sx + 3 * 6, grab.sy - 4 * 6));
        await eventually(() => expect(replay.answered("updateDrag")).toBe(6));
        expect(replay.exchanges.slice(atRejection).map(exchange => [exchange.type, exchange.ordinal, exchange.golden.requestId]))
          .toEqual([["createSession", 2, "req_reseed"], ["beginDrag", 2, "req_begin_2"], ["updateDrag", 6, "req_drag_6"]]);
        expect(replay.exchanges[atRejection].app.seed).toEqual(lastValid.coords3dByAtomId);
        expect(replay.frames.filter(frame => frame.type === "createSession" && frame.ordinal === 2).every(accepts)).toBe(true);
        expect(rejected().map(frame => frame.goldenRequestId)).toEqual([STEREO_FIRST_REJECTED, "req_drag_6"]);

        // The window publishes the blocked tug with the guard's warning (only the second rejection sets one).
        await eventually(() => expect(status())
          .toBe("Interactive 3D kept the last valid geometry because the stereocenter at C2 would invert."));

        // Blocked: a further move sends nothing more. The release restarts the session from the last
        // valid frame before it ends the drag; the golden has no third createSession, so the replay
        // refuses it and the release keeps the blocked geometry. The session's dispose is the next
        // request the replay answers (checked with the full order below).
        await act(async () => pointer(svg, "pointermove", grab.sx + 3 * 7, grab.sy - 4 * 7));
        expect(refused).toEqual([]);
        await act(async () => pointer(svg, "pointerup", grab.sx + 3 * 7, grab.sy - 4 * 7));
        await eventually(() => expect(refused).toEqual(["createSession"]));
      }

      const consumed = replay.frames.filter(accepts).at(-1);
      expect(consumed, `${platform}/${transcript}: the replay answered no frame the window's check accepts`).toBeDefined();
      if (transcript === "stereo") expect([consumed!.type, consumed!.ordinal, consumed!.reason]).toEqual(["createSession", 2, "initial-relax"]);
      const beforeFlatten = snapshot().pages[0].objects;
      await act(async () => {
        pointer(svg, "pointerdown", 20, 20);
        pointer(svg, "pointerup", 20, 20);
      });
      await eventually(() => expect(overlay()).toBeNull());
      // The flatten committed: the document changed, under its own undo label (checked last, below).
      expect(status()).toContain("Flattened");
      const afterFlatten = snapshot().pages[0].objects;
      expect(afterFlatten).not.toEqual(beforeFlatten);

      // Atom ids, elements, charges, isotopes, radicals and bond orders all survive the flatten.
      const flattened = getSelectedMolecule(snapshot())!;
      expect(graphOf(flattened)).toEqual(original);
      const charges = molfileAtomProperty(molfile, "CHG");
      const isotopes = molfileAtomProperty(molfile, "ISO");
      const radicals = molfileAtomProperty(molfile, "RAD");
      expect(flattened.atoms.map(atom => atom.formalCharge ?? 0)).toEqual(ids.map((_, i) => charges.get(i) ?? 0));
      expect(flattened.atoms.map(atom => atom.isotope)).toEqual(ids.map((_, i) => isotopes.get(i)));
      // A V2000 doublet (M  RAD 2) is one unpaired electron.
      expect(flattened.atoms.map(atom => atom.markRadicals ?? 0)).toEqual(ids.map((_, i) => radicals.has(i) ? 1 : 0));
      expect([...isotopes]).toEqual([[isotopeAtom - 1, mass]]);
      expect([...radicals]).toEqual([[radicalAtom - 1, 2]]);
      if (transcript === "structure43") expect([...charges]).toEqual([[12, 1], [23, -1]]);
      expect(await copySmiles()).toBe(smilesBefore);
      const coords = spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)!;
      const expected: Record<string, Engine3DCoordinate> = {};
      const actual: Record<string, Engine3DCoordinate> = {};
      flattened.atoms.forEach((atom, i) => {
        expected[atom.id] = consumed!.coords3dByAtomId[atom.id];
        actual[atom.id] = { x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] };
      });
      expect(actual).toEqual(expected);

      // The window's n-th request of each type was answered with the golden's n-th of that type,
      // its dragged atom matched by molfile index, and every frame is keyed by the window's atom ids.
      await eventually(() => expect(replay.answered("dispose")).toBe(1));
      if (transcript === "stereo") {
        expect([replay.answered("createSession"), replay.answered("updateDrag"), replay.answered("endDrag")]).toEqual([2, 6, 0]);
      }
      for (const exchange of replay.exchanges) {
        const nth = golden.requests.filter(entry => entry.request.type === exchange.type)[exchange.ordinal - 1];
        expect(exchange.golden.requestId).toBe(nth.request.requestId);
        expect(exchange.app.atom).toBe(exchange.golden.atom);
      }
      const sentByGolden = golden.requests.map(entry => entry.request.requestId)
        .filter((_, i) => golden.requests[i].request.type !== "commit");
      expect(replay.exchanges.map(exchange => exchange.golden.requestId))
        .toEqual(transcript === "stereo" ? STEREO_WINDOW_REQUESTS : sentByGolden);
      for (const frame of replay.frames) expect(Object.keys(frame.coords3dByAtomId).sort()).toEqual([...ids].sort());

      await command("edit.undo");
      expect(status()).toBe("Undid Flatten Interactive 3D");
      expect(snapshot().pages[0].objects).toEqual(beforeFlatten);
      await command("edit.redo");
      expect(status()).toBe("Redid Flatten Interactive 3D");
      expect(snapshot().pages[0].objects).toEqual(afterFlatten);
      console.log(`${platform}/${transcript}: flatten consumed ${consumed!.goldenRequestId} (${consumed!.reason ?? consumed!.eventType}); ` +
        `rejected ${rejected().map(frame => `${frame.goldenRequestId} ${frame.reason}`).join(", ") || "none"}`);
    }, 60_000);
  });
});

/** One module session as the window drove it: every request line it sent and every line returned, in order. */
interface ModuleSessionRecord {
  requests: string[];
  replies: string[];
}

/** A message the window sent or received, parsed once so that each frame is one object throughout. */
interface ModuleMessage {
  type?: string; eventType?: string; requestId?: string; reason?: string; coordinateRevision?: number; ok?: boolean;
  coords3dByAtomId?: Record<string, Engine3DCoordinate>;
  input?: { coords3dByAtomId?: Record<string, Engine3DCoordinate> };
}

/**
 * What happened, in order: each request the window sent, each line the module returned, each press
 * the test made on the overlay (a press starts a gesture: beginEngine3dWorkspaceDrag), and each
 * output that reported the session ended (exited or timed out).
 */
type ModuleLogEntry = { kind: "request" | "reply"; message: ModuleMessage } | { kind: "press" } | { kind: "exit" };

const isFrame = (message: ModuleMessage) => message.type === "event" &&
  (message.eventType === "ready" || message.eventType === "coordinatesChanged") && message.coords3dByAtomId !== undefined;

type ModuleCoords = Record<string, Engine3DCoordinate>;

/**
 * One reseed attempt (a createSession after the first): its seed, the seed the reseed rule
 * prescribes for it, its frames, whether its reply was terminal (an error, a closed event, or the
 * session ending) and whether it succeeded: its whole reply left needsReseed clear and was not terminal.
 */
interface ReseedAttempt {
  requestId: string; seed?: ModuleCoords; expectedSeed?: ModuleCoords; frames: ModuleMessage[];
  terminal: boolean; succeeded?: boolean;
}

/** One reseed: its attempts in order, and whether the window stopped while the rule still required another attempt. */
interface ReseedRecord { attempts: ReseedAttempt[]; missedRetry: boolean }

/** engine3dSidecar.ts's sameEngine3dCoords: every atom at exactly the same place. */
function sameCoords(a: ModuleCoords, b: ModuleCoords): boolean {
  return Object.entries(a).every(([id, point]) => {
    const other = b[id];
    return other !== undefined && point.x === other.x && point.y === other.y && point.z === other.z;
  });
}

/**
 * The geometry the window keeps, replayed from the log with the window's own check, as
 * engine3dSidecar.ts reduces it (reduceEngine3dCoordinates, beginEngine3dWorkspaceDrag,
 * reseedEngine3dWorkspaceIfNeeded):
 * - a frame the check accepts becomes the shown geometry and clears needsReseed, and the shown
 *   geometry it replaces, when different, becomes the previous valid one; a rejected frame counts
 *   (a reseed's repeated embed of the same revision excepted) and sets needsReseed; from two
 *   rejections on the tug is blocked and frames are ignored; a press resets the count;
 * - a createSession after the first is a reseed attempt. It starts with the count at 0. It is judged
 *   from its whole reply: terminal when the reply carries an error response, an error or closed
 *   event, or the session ends; succeeded when it is not terminal and its frames, all of them, leave
 *   needsReseed clear. The window then restores the count from before the reseed;
 * - the reseed rule fixes each attempt's seed: the last valid frame, then the most recent distinct
 *   validated frame before it (both as they were when the reseed began), skipping any seed in the
 *   failed-seed cache (the last two seeds whose attempts failed without a terminal reply). An attempt
 *   that failed without a terminal reply must be followed by the next such seed while one remains;
 *   a terminal reply ends the reseed;
 * - when a reseed ends without success (the window's next request is not another attempt), the
 *   window shows the last valid geometry from before the reseed, blocked, with the previous valid
 *   geometry from before it.
 */
function windowGeometry(log: readonly ModuleLogEntry[], accepts: (frame: ModuleMessage) => boolean) {
  let shown: ModuleMessage | undefined;
  let previousValid: ModuleCoords | undefined;
  let rejected = 0;
  let needsReseed = false;
  let revision = 0;
  let creates = 0;
  let failedSeeds: ModuleCoords[] = [];
  let reseed: {
    lastValid: ModuleMessage | undefined; previousValid: ModuleCoords | undefined; rejectedBefore: number;
    candidates: ModuleCoords[]; record: ReseedRecord;
  } | undefined;
  let attempt: ReseedAttempt | undefined;
  const attempts: ReseedAttempt[] = [];
  const reseeds: ReseedRecord[] = [];
  /** The next seed the rule allows, taken from the reseed's remaining candidates. */
  const nextSeed = (): ModuleCoords | undefined => {
    while (reseed && reseed.candidates.length > 0) {
      const candidate = reseed.candidates.shift()!;
      if (!failedSeeds.some(failed => sameCoords(failed, candidate))) return candidate;
    }
    return undefined;
  };
  const endAttempt = () => {
    if (!attempt) return;
    attempt.succeeded = !needsReseed && !attempt.terminal;
    if (attempt.succeeded) {
      rejected = reseed!.rejectedBefore;
      reseed = undefined;
    } else if (!attempt.terminal && attempt.seed) {
      failedSeeds = [...failedSeeds.slice(-1), attempt.seed];
    } else {
      reseed!.candidates = [];
    }
    attempt = undefined;
  };
  const giveUp = () => {
    if (!reseed) return;
    // The rule required another attempt if a candidate not in the cache remains.
    reseed.record.missedRetry = reseed.candidates.some(candidate => !failedSeeds.some(failed => sameCoords(failed, candidate)));
    shown = reseed.lastValid;
    previousValid = reseed.previousValid;
    rejected = 2;
    needsReseed = true;
    reseed = undefined;
  };
  for (const entry of log) {
    if (entry.kind === "press") {
      rejected = 0;
      continue;
    }
    if (entry.kind === "exit") {
      if (attempt) attempt.terminal = true;
      continue;
    }
    const { message } = entry;
    if (entry.kind === "request") {
      endAttempt();
      if (message.type !== "createSession") {
        giveUp();
        continue;
      }
      creates += 1;
      if (creates === 1) continue;
      if (!reseed) {
        const candidates = [shown?.coords3dByAtomId, previousValid].filter((coords): coords is ModuleCoords => coords !== undefined);
        reseed = { lastValid: shown, previousValid, rejectedBefore: rejected, candidates, record: { attempts: [], missedRetry: false } };
        reseeds.push(reseed.record);
      }
      attempt = {
        requestId: message.requestId!, seed: message.input?.coords3dByAtomId, expectedSeed: nextSeed(), frames: [], terminal: false
      };
      attempts.push(attempt);
      reseed.record.attempts.push(attempt);
      rejected = 0;
      needsReseed = true;
      continue;
    }
    if (attempt && ((message.type === "response" && message.ok === false) ||
        (message.type === "event" && (message.eventType === "error" || message.eventType === "closed")))) {
      attempt.terminal = true;
    }
    if (!isFrame(message)) continue;
    if (attempt && message.requestId === `${attempt.requestId}.event`) attempt.frames.push(message);
    const nextRevision = message.coordinateRevision ?? revision;
    if (rejected < 2) {
      if (accepts(message)) {
        if (shown && !sameCoords(shown.coords3dByAtomId!, message.coords3dByAtomId!)) previousValid = shown.coords3dByAtomId;
        shown = message;
        needsReseed = false;
      } else {
        const repeatedEmbed = needsReseed && message.reason === "embed" && nextRevision === revision;
        rejected += repeatedEmbed ? 0 : 1;
        needsReseed = true;
      }
    }
    revision = nextRevision;
  }
  endAttempt();
  giveUp();
  return { shown, blocked: rejected >= 2, attempts, reseeds };
}

/**
 * The module transport, wrapped to record what the window sends (its own targets, refined seed and
 * reseeds) and every line the module returns, per session and in one ordered log. It forwards every
 * call unchanged, except with `rejectFirstReseed`: every frame answering the window's first reseed
 * (its second createSession) reaches the window with the coordinates `rejectFirstReseed` returns
 * then, a geometry the window's check rejects, so that reseed fails whatever the module computed.
 * The sessions' reply lines stay the module's own (they are replayed byte for byte below); the log
 * has what the window received.
 */
function createRecordingModuleTransport({ rejectFirstReseed }: { rejectFirstReseed?: () => ModuleCoords } = {}) {
  const inner = createEngine3dModuleTransport({ workerFactory: createEngine3dNodeWorkerFactory(), log: () => {} });
  const sessions: ModuleSessionRecord[] = [];
  const byProcess = new Map<string, ModuleSessionRecord>();
  /** Every message the window sent or received, and every press, in order. */
  const log: ModuleLogEntry[] = [];
  const typeById = new Map<string, string>();
  const answeredIds = new Set<string>();
  let creates = 0;
  let injected: { requestId: string; coords: ModuleCoords } | undefined;
  const recordRequests = (record: ModuleSessionRecord, lines: readonly string[]) => {
    for (const line of lines) {
      record.requests.push(line);
      const request = JSON.parse(line) as ModuleMessage;
      log.push({ kind: "request", message: request });
      if (typeof request.requestId === "string" && typeof request.type === "string") typeById.set(request.requestId, request.type);
      if (request.type === "createSession" && (creates += 1) === 2 && rejectFirstReseed) {
        injected = { requestId: `${request.requestId}.event`, coords: rejectFirstReseed() };
      }
    }
  };
  const recordReplies = (handle: Engine3dSessionHandle, output: Engine3dSidecarSessionOutput) => {
    const record = byProcess.get(handle.processSessionId);
    const delivered: string[] = [];
    for (const line of output.stdoutLines) {
      record?.replies.push(line);
      let message = JSON.parse(line) as ModuleMessage;
      let sent = line;
      if (injected && message.requestId === injected.requestId && isFrame(message)) {
        message = { ...message, coords3dByAtomId: injected.coords };
        sent = JSON.stringify(message);
      }
      delivered.push(sent);
      log.push({ kind: "reply", message });
      if (message.type === "response" && typeof message.requestId === "string") answeredIds.add(message.requestId);
    }
    if (output.exited || output.timedOut) log.push({ kind: "exit" });
    return { ...output, stdoutLines: delivered };
  };
  const transport: Engine3dTransport = {
    async start(lines, options) {
      const record: ModuleSessionRecord = { requests: [], replies: [] };
      sessions.push(record);
      recordRequests(record, lines);
      const started = await inner.start(lines, options);
      byProcess.set(started.handle.processSessionId, record);
      recordReplies(started.handle, started.output);
      return started;
    },
    async send(handle, lines) {
      const record = byProcess.get(handle.processSessionId);
      if (record) recordRequests(record, lines);
      return recordReplies(handle, await inner.send(handle, lines));
    },
    async poll(handle) {
      return recordReplies(handle, await inner.poll(handle));
    },
    async stop(handle) {
      return recordReplies(handle, await inner.stop(handle));
    },
    busy: handle => inner.busy(handle)
  };
  return {
    transport,
    sessions,
    log,
    /** Notes a press on the overlay, made right after this call. */
    press: () => log.push({ kind: "press" }),
    /** How many requests of this type the window sent that the module has answered. */
    answered: (type: string) => [...answeredIds].filter(id => typeById.get(id) === type).length,
    /** Whether every request the window sent has its response. */
    allAnswered: () => [...typeById.keys()].every(id => answeredIds.has(id)),
    /** Every request the window sent, in order. */
    requests: () => log.flatMap(entry => entry.kind === "request" ? [entry.message] : []),
    /** Every ready and coordinatesChanged message with coordinates, in the order returned; one object per line. */
    frames: () => log.flatMap(entry => entry.kind === "reply" && isFrame(entry.message) ? [entry.message] : [])
  };
}

/** graphOf with each bond's ends as an unordered pair. */
function structureOf(molecule: MoleculeObject) {
  const { atoms, bonds } = graphOf(molecule);
  return { atoms, bonds: bonds.map(({ id, fromAtomId, toAtomId, order }) => ({ id, ends: [fromAtomId, toAtomId].sort(), order })) };
}

/** Each stereocentre's and each stereo double bond's descriptor, read from the molecule's own molfile. */
function stereoDescriptors(molecule: MoleculeObject) {
  const molfile = serializeSpin3dMolfile(molecule);
  return { centers: perceiveStereoCentersFromMolfile(molfile), doubleBonds: perceiveDoubleBondStereoFromMolfile(molfile) };
}

// The same window, open, pulls, release and flatten as above, answered by the WebAssembly module
// through the module transport instead of a golden. No golden frame is looked up here: the window
// numbers its own requests and may refine its seed and reseed, so no golden answers its requests.
// The module meets the natives on identical inputs in the contract suite and the parity gate.
describe("Interactive 3D flatten on the WebAssembly module", () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    vi.mocked(writeClipboardText).mockReset().mockResolvedValue(true);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    Element.prototype.setPointerCapture = captureMethods.set;
    Element.prototype.releasePointerCapture = captureMethods.release;
    Element.prototype.hasPointerCapture = captureMethods.has;
    vi.unstubAllGlobals();
    setEngine3dTransportForTesting();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const page = () => container.querySelector<HTMLElement>(".page")!;
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function copySmiles(): Promise<string> {
    vi.mocked(writeClipboardText).mockClear();
    await command("clipboard.copyAs.smiles");
    await eventually(() => expect(writeClipboardText).toHaveBeenCalledOnce());
    return vi.mocked(writeClipboardText).mock.calls[0][0];
  }

  /**
   * The window opens the drawing, pulls, releases and flattens on the module, recovering from each
   * rejection by the reseed rule. With `failFirstReseed`, the first reseed's frames are rejected
   * (createRecordingModuleTransport), so the window must retry from the most recent distinct
   * validated frame.
   */
  async function runModuleFlatten(transcript: (typeof TRANSCRIPTS)[number], { failFirstReseed = false } = {}) {
    // The drawing and gestures of the replay case; the golden supplies only the molfile, seed and gesture counts.
    const golden = readEngine3dGolden(RELEASE_NATIVES[0], transcript);
    const create = golden.requests[0].request as Engine3DCreateSessionRequest;
    expect(create.type).toBe("createSession");
    const { atomIdByMolfileIndex: goldenIds, coords3dByAtomId: goldenSeed } = create.input;
    const molfile = annotated(create.input.molfile, ANNOTATIONS[transcript]);
    const drawn = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, molfile, "molfile-v2000");
    const drawnMolecule = getSelectedMolecule(drawn)!;
    expect(drawnMolecule.atoms.map(atom => atom.element)).toEqual(parseMolfileGraph(molfile).atoms.map(atom => atom.element));
    expect(drawnMolecule.atoms).toHaveLength(goldenIds.length);
    const ids = drawnMolecule.atoms.map(atom => atom.id);
    const seed = Float64Array.from(goldenIds.flatMap(id => {
      const point = goldenSeed![id];
      return [point.x, point.y, point.z];
    }));
    const initial = attachSpin3dModelFromConformer(drawn, drawnMolecule.id, { coords3d: seed, orientation });
    const molecule = getSelectedMolecule(initial)!;
    // A-02's expectation: the saved structure as drawn (checked against the molfile below), and its stereo descriptors.
    const originalStereo = stereoDescriptors(molecule);

    // The stereo guard has something to guard: the drawing carries stereo descriptors.
    expect(originalStereo.centers.length + originalStereo.doubleBonds.length,
      `module/${transcript}: the drawing has no stereo descriptors for the guard to keep`).toBeGreaterThan(0);

    const reference = new Spin3dStereoReference(await ensureRdkit(), molecule);
    const checks = new WeakMap<ModuleMessage, boolean>();
    const accepts = (frame: ModuleMessage) => {
      let verdict = checks.get(frame);
      if (verdict === undefined) {
        const ordered = engine3dCoordsInAtomOrder(ids, frame.coords3dByAtomId!);
        verdict = ordered ? reference.checkGeometry(ordered, true) === undefined : false;
        checks.set(frame, verdict);
      }
      return verdict;
    };

    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    page().getBoundingClientRect = () => rectFor(initial);
    const smilesBefore = await copySmiles();

    const recorder = createRecordingModuleTransport(failFirstReseed ? {
      // The geometry of the frame whose rejection started the reseed.
      rejectFirstReseed: () => recorder.frames().filter(frame => !accepts(frame)).at(-1)!.coords3dByAtomId!
    } : {});
    const frames = recorder.frames;
    setEngine3dTransportForTesting(recorder.transport);
    await command("structure.openInteractive3d");
    await eventually(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    const svg = overlay()!;
    expect(svg).toBeTruthy();
    svg.getBoundingClientRect = () => rectFor(initial);

    const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
      centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    /** Where the window draws an atom: in the geometry it keeps (windowGeometry), else the seed. */
    const drawnAt = (atomIndex: number) => {
      const { shown } = windowGeometry(recorder.log, accepts);
      const coords = shown ? engine3dCoordsInAtomOrder(ids, shown.coords3dByAtomId!)! : seed;
      return projectSpin(coords, pairs, orientation, placement).atoms[atomIndex];
    };
    const gestures: { atomIndex: number; updates: number }[] = [];
    for (const { request } of golden.requests) {
      if (request.type === "beginDrag") gestures.push({ atomIndex: goldenIds.indexOf(request.atomId), updates: 0 });
      if (request.type === "updateDrag") gestures[gestures.length - 1].updates += 1;
    }
    expect(gestures.length).toBeGreaterThan(0);
    const rejectedSince = (from: number) => frames().slice(from).some(frame => !accepts(frame));
    const createSessions = () => recorder.requests().filter(request => request.type === "createSession");

    /**
     * After the check rejected a frame returned since `from`, the window's next pointer action must
     * reseed from the last valid frame (createSession with that frame's coordinates as its seed),
     * never drop it. A press first (`press`) starts a new gesture, as after a rejected settle; the
     * move then goes `step` (3, -4) steps from `origin`. Waits until the window has either sent the
     * move after a reseed that succeeded (beginDrag, then updateDrag) or given up, and checks that
     * outcome against the reseed's full reply (windowGeometry). Then releases the pointer.
     */
    async function recoverAfterRejection(from: number, origin: { sx: number; sy: number }, step: number, press: boolean) {
      const all = frames();
      const firstRejected = all.findIndex((frame, index) => index >= from && !accepts(frame));
      expect(firstRejected).toBeGreaterThanOrEqual(0);
      const lastValid = all.slice(0, firstRejected).filter(accepts).at(-1);
      expect(lastValid, `module/${transcript}: no frame was accepted before the first rejection`).toBeDefined();
      const createsBefore = createSessions().length;
      const [beginsBefore, updatesBefore] = [recorder.answered("beginDrag"), recorder.answered("updateDrag")];
      const reseedFrom = frames().length;
      const at = (n: number) => [origin.sx + 3 * n, origin.sy - 4 * n] as const;
      if (press) {
        recorder.press();
        await act(async () => pointer(svg, "pointerdown", origin.sx, origin.sy));
      }
      await act(async () => pointer(svg, "pointermove", ...at(step)));

      // The recovery request goes out, seeded with the last valid frame.
      await eventually(() => expect(createSessions().length, `module/${transcript}: the window sent no reseed after the rejection`)
        .toBeGreaterThan(createsBefore));
      expect(createSessions()[createsBefore].input?.coords3dByAtomId).toEqual(lastValid!.coords3dByAtomId);

      // The window either carries on with the move after a reseed that succeeded, or gives up.
      await eventually(() => {
        expect(recorder.allAnswered()).toBe(true);
        const attempts = windowGeometry(recorder.log, accepts).attempts.slice(createsBefore - 1);
        expect(attempts.length).toBeGreaterThan(0);
        if (attempts.some(attempt => attempt.succeeded)) {
          expect([recorder.answered("beginDrag"), recorder.answered("updateDrag")]).toEqual([beginsBefore + 1, updatesBefore + 1]);
        } else {
          expect(status()).toMatch(/^Interactive 3D kept the last valid geometry because the solver could not restart the tug /);
        }
      });
      const { attempts: allAttempts } = windowGeometry(recorder.log, accepts);
      const attempts = allAttempts.slice(createsBefore - 1);
      const succeeded = attempts.some(attempt => attempt.succeeded);
      // Only the last attempt may succeed (the window stops at the first that does), each attempt
      // has frames, and a second attempt starts from a different, earlier valid frame.
      expect(attempts.slice(0, -1).every(attempt => !attempt.succeeded)).toBe(true);
      expect(attempts.every(attempt => attempt.frames.length > 0)).toBe(true);
      expect(attempts.length).toBeLessThanOrEqual(2);
      if (attempts.length === 2) {
        expect(attempts[1].seed).not.toEqual(attempts[0].seed);
        expect(all.slice(0, firstRejected).filter(accepts).map(frame => frame.coords3dByAtomId)).toContainEqual(attempts[1].seed);
      }
      // Each attempt was seeded as the reseed rule prescribes, judged from its whole reply, and the
      // window made every attempt the rule required: it never gave up while a seed remained.
      const reseed = windowGeometry(recorder.log, accepts).reseeds.at(-1)!;
      expect(reseed.attempts).toEqual(attempts);
      for (const [index, attempt] of attempts.entries()) {
        expect(attempt.expectedSeed, `module/${transcript}: reseed attempt ${index + 1} has no seed left under the rule`).toBeDefined();
        expect(attempt.seed, `module/${transcript}: reseed attempt ${index + 1} is not seeded by the rule`).toEqual(attempt.expectedSeed);
      }
      expect(reseed.missedRetry, `module/${transcript}: the window gave up while the reseed rule required another attempt`).toBe(false);
      if (failFirstReseed) {
        // The injected failure: the first attempt, from the last valid frame, failed on its frames
        // alone, and the window retried from the most recent distinct validated frame before it.
        expect(attempts[0].seed).toEqual(lastValid!.coords3dByAtomId);
        expect([attempts[0].succeeded, attempts[0].terminal]).toEqual([false, false]);
        expect(attempts).toHaveLength(2);
        expect(sameCoords(attempts[1].seed!, attempts[0].seed!)).toBe(false);
      }

      if (succeeded) {
        // After the reseed the window sent the move itself, in this order.
        const sentSince = recorder.requests().slice(recorder.requests().indexOf(createSessions().at(-1)!)).map(request => request.type);
        expect(sentSince).toEqual(["createSession", "beginDrag", "updateDrag"]);
        await act(async () => pointer(svg, "pointerup", ...at(step)));
        await eventually(() => {
          expect(recorder.allAnswered()).toBe(true);
          expect(status()).toMatch(new RegExp(`${interactive3dPhaseLabel("ready")}|^Interactive 3D kept the last valid geometry because `));
        });
        expect(holdsADrag(recorder.requests().map(request => request.type))).toBe(false);
      } else {
        // Blocked: a further move sends nothing. The release would restart the session, but every
        // seed the reseed rule allows has already failed, so it sends only the endDrag a begun drag
        // is owed (none when the reseed failed at the press, before any beginDrag); the stereo guard
        // keeps the last valid frame whatever the settle returns.
        const sent = recorder.requests().length;
        const types = recorder.requests().map(request => request.type);
        const owed = types.lastIndexOf("beginDrag") > types.lastIndexOf("endDrag");
        await act(async () => pointer(svg, "pointermove", ...at(step + 1)));
        await act(async () => pointer(svg, "pointerup", ...at(step + 1)));
        await eventually(() => expect(recorder.allAnswered()).toBe(true));
        expect(recorder.requests().slice(sent).map(request => request.type)).toEqual(owed ? ["endDrag"] : []);
        expect(holdsADrag(recorder.requests().map(request => request.type))).toBe(false);
      }
      return { lastValid: lastValid!, reseedFrom, succeeded };
    }

    let recovery: Awaited<ReturnType<typeof recoverAfterRejection>> | undefined;
    gestureLoop: for (const [gesture, { atomIndex, updates }] of gestures.entries()) {
      expect(atomIndex).toBeGreaterThanOrEqual(0);
      const grab = drawnAt(atomIndex);
      recorder.press();
      await act(async () => pointer(svg, "pointerdown", grab.sx, grab.sy));
      await eventually(() => expect(recorder.answered("beginDrag")).toBe(gesture + 1));
      const sent = recorder.answered("updateDrag");
      for (let moves = 1; moves <= updates; moves += 1) {
        const seen = frames().length;
        await act(async () => pointer(svg, "pointermove", grab.sx + 3 * moves, grab.sy - 4 * moves));
        await eventually(() => expect(recorder.answered("updateDrag")).toBe(sent + moves));
        if (rejectedSince(seen)) {
          // The next move must reseed from the last valid frame, pointer still down.
          recovery = await recoverAfterRejection(seen, grab, moves + 1, false);
          break gestureLoop;
        }
      }
      const beforeRelease = frames().length;
      await act(async () => pointer(svg, "pointerup", grab.sx + 3 * updates, grab.sy - 4 * updates));
      await eventually(() => expect(recorder.answered("endDrag")).toBe(gesture + 1));
      expect(holdsADrag(recorder.requests().map(request => request.type))).toBe(false);
      expect(status()).not.toContain(interactive3dPhaseLabel("pulling"));
      expect(recorder.answered("updateDrag")).toBe(sent + updates);
      if (rejectedSince(beforeRelease)) {
        // The window's check rejected the settle: it keeps the last valid geometry and says so. The
        // next gesture, pressed on the atom where the window now draws it, must reseed.
        await eventually(() => expect(status()).toMatch(/^Interactive 3D kept the last valid geometry because /));
        recovery = await recoverAfterRejection(beforeRelease, drawnAt(atomIndex), 1, true);
        break;
      }
      await eventually(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
    }

    // The stereo guard engaged: the check rejected at least one frame the module returned, and the
    // window recovered from it as checked above.
    expect(frames().some(frame => !accepts(frame)), `module/${transcript}: the stereo guard never rejected a frame`).toBe(true);
    expect(recovery).toBeDefined();

    // The frame the flatten must consume: the geometry the window keeps (windowGeometry). After a
    // reseed that succeeded, it is a frame returned from the reseed on; after one that failed, the
    // last valid frame from before the rejection.
    const geometry = windowGeometry(recorder.log, accepts);
    const consumed = geometry.shown;
    expect(consumed, `module/${transcript}: the module returned no frame the window's check accepts`).toBeDefined();
    expect(accepts(consumed!)).toBe(true);
    if (recovery!.succeeded) {
      expect(frames().indexOf(consumed!)).toBeGreaterThanOrEqual(recovery!.reseedFrom);
    } else {
      expect(consumed).toBe(recovery!.lastValid);
      expect(geometry.blocked).toBe(true);
    }
    await act(async () => {
      pointer(svg, "pointerdown", 20, 20);
      pointer(svg, "pointerup", 20, 20);
    });
    await eventually(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");

    // Atom ids, elements, charges, isotopes, radicals, bond orders and stereo descriptors: exactly A-02's expectation.
    // A bond's drawn direction is not part of the structure: the flatten redraws wedges from the
    // consumed geometry and may draw a wedged bond from its other end. Its id, ends and order are.
    const flattened = getSelectedMolecule(snapshot())!;
    expect(structureOf(flattened)).toEqual(structureOf(molecule));
    // The atoms as the drawn molfile states them, read from the molfile itself (not from the
    // molecule the flatten started from): element, charge, isotope and radical, atom by atom.
    const charges = molfileAtomProperty(molfile, "CHG");
    const isotopes = molfileAtomProperty(molfile, "ISO");
    const radicals = molfileAtomProperty(molfile, "RAD");
    const molfileAtoms = parseMolfileGraph(molfile).atoms;
    expect(structureOf(flattened).atoms).toEqual(ids.map((id, i) => ({
      id, element: molfileAtoms[i].element, formalCharge: charges.get(i) ?? 0, isotope: isotopes.get(i),
      // A V2000 doublet (M  RAD 2) is one unpaired electron.
      radicals: radicals.has(i) ? 1 : 0
    })));
    const { isotope: [isotopeAtom, mass], radical: radicalAtom } = ANNOTATIONS[transcript];
    expect([...isotopes]).toEqual([[isotopeAtom - 1, mass]]);
    expect([...radicals]).toEqual([[radicalAtom - 1, 2]]);
    expect(stereoDescriptors(flattened)).toEqual(originalStereo);
    expect(await copySmiles()).toBe(smilesBefore);

    // The flatten consumed the frame the window keeps (above), atom by atom id.
    const coords = spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)!;
    const expected: Record<string, Engine3DCoordinate> = {};
    const actual: Record<string, Engine3DCoordinate> = {};
    flattened.atoms.forEach((atom, i) => {
      expected[atom.id] = consumed!.coords3dByAtomId![atom.id];
      actual[atom.id] = { x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] };
    });
    expect(actual).toEqual(expected);

    // The window's own requests, sent unchanged to a fresh module session in Node, give the same
    // reply lines byte for byte, session by session.
    await eventually(() => expect(recorder.answered("dispose")).toBe(recorder.sessions.length));
    expect(recorder.allAnswered()).toBe(true);
    expect(recorder.sessions.length).toBeGreaterThan(0);
    for (const [index, record] of recorder.sessions.entries()) {
      const session = await createNodeAvogadro3dSession();
      const replies: string[] = [];
      try {
        for (const line of record.requests) replies.push(...session.handle(line));
      } finally {
        session.dispose();
      }
      expect(replies.map(line => `${line}\n`).join(""), `module/${transcript}: session ${index + 1}`)
        .toBe(record.replies.map(line => `${line}\n`).join(""));
    }
    const rejected = frames().filter(frame => !accepts(frame));
    console.log(`module/${transcript}: ${recorder.sessions.length} session(s), ${frames().length} frames, ` +
      `flatten consumed ${consumed!.requestId} (${consumed!.reason ?? consumed!.eventType}); ` +
      `rejected ${rejected.map(frame => `${frame.requestId} ${frame.reason}`).join(", ") || "none"}` +
      `; reseed ${geometry.attempts.map(attempt => `${attempt.requestId} ${attempt.succeeded ? "succeeded" : "failed"}`).join(", ")}` +
      `${geometry.blocked ? "; tug blocked" : ""}`);
  }

  it.each(TRANSCRIPTS)("%s: the pull, settle and flatten keep the structure, consume the last accepted module frame, and replay byte for byte",
    transcript => runModuleFlatten(transcript), 120_000);

  it.each(TRANSCRIPTS)("%s: when the first reseed fails, the window retries from the most recent distinct validated frame before it flattens",
    transcript => runModuleFlatten(transcript, { failFirstReseed: true }), 120_000);

  // Closing Interactive 3D (Esc here) ends a busy engine in the same task. These go through the
  // window's own command queue and the real module transport; only the worker is scripted.
  describe("closing a busy session", () => {
    /** The answer to one request's line, or `undefined` to leave its batch unanswered for good. */
    type Answer = (request: ModuleMessage) => string[] | undefined;

    /**
     * A module worker that records what it is sent and counts `terminate`. It answers each batch on a
     * microtask, as a worker's message arrives after the post returns, unless `answer` leaves a line
     * of it unanswered.
     */
    class ScriptedModuleWorker {
      readonly posted: Engine3dWorkerRequest[] = [];
      terminated = 0;
      /** What the window had sent when the worker was terminated. */
      sentAtTermination?: string[];
      private answered = 0;
      private readonly listeners = new Set<(event: { data?: unknown }) => void>();

      constructor(private readonly answer: Answer) {}

      postMessage(message: Engine3dWorkerRequest): void {
        this.posted.push(structuredClone(message));
        if (message.kind !== "lines") return;
        const replies = message.lines.map(line => this.answer(JSON.parse(line) as ModuleMessage));
        if (replies.some(reply => reply === undefined)) return;
        queueMicrotask(() => {
          if (this.terminated) return;
          this.answered += 1;
          const data: Engine3dWorkerResponse = { kind: "output", seq: this.answered, lines: replies.flatMap(reply => reply!), diagnostics: "" };
          for (const listener of this.listeners) listener({ data });
        });
      }

      terminate(): void {
        this.terminated += 1;
        this.sentAtTermination ??= this.requestTypes();
      }

      addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
        if (type === "message") this.listeners.add(listener);
      }

      removeEventListener(): void {}

      /** The type of every request line the window sent, in order. */
      requestTypes(): string[] {
        return this.posted.flatMap(message => message.kind === "lines" ? message.lines.map(line => JSON.parse(line).type as string) : []);
      }
    }

    /**
     * The module's protocol, with the window's own seed as every frame (so the window's stereo check
     * accepts each one and the atoms stay where they are drawn); requests of an `unanswered` type
     * never answer.
     */
    function answering(unanswered: readonly string[] = []): Answer {
      let revision = 0;
      let coords: ModuleCoords | undefined;
      return request => {
        if (unanswered.includes(request.type ?? "")) return undefined;
        const line = (body: object) => JSON.stringify({
          protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId, ...body
        });
        const ok = line({ type: "response", ok: true, result: { sessionId: "session" } });
        const frame = (reason: string) => line({
          type: "event", eventType: "coordinatesChanged", reason, coordinateRevision: ++revision, coords3dByAtomId: coords
        });
        switch (request.type) {
          case "createSession":
            coords = request.input?.coords3dByAtomId;
            return [ok, line({
              type: "event", eventType: "ready", coordinateRevision: revision, coords3dByAtomId: coords,
              capabilities: { headlessPhysics: true, worldSpaceDrag: true, frontendRendering: true, autoOptimize: true, forceField: "UFF" }
            }), frame("initial-relax")];
          case "updateDrag":
            return [ok, frame("drag")];
          case "endDrag":
            return [ok, frame("settle")];
          default:
            return [ok];
        }
      };
    }

    /** Every worker the running test started. */
    const scriptedWorkers: ScriptedModuleWorker[] = [];
    // Every drag a test began ends with endDrag before the test leaves it, unless its session closed
    // (its worker was terminated or sent dispose). Runs before the window unmounts.
    afterEach(async () => {
      const started = scriptedWorkers.splice(0);
      await eventually(() => {
        for (const worker of started) {
          const types = worker.requestTypes();
          if (worker.terminated || types.includes("dispose")) continue;
          expect(holdsADrag(types), `a session still holds a drag it began: ${types.join(", ")}`).toBe(false);
        }
      });
    });

    const canceled = "Interactive 3D canceled";
    const escape = () => act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    /** Real time passes with the window's timers running, past the transport's 250 ms reply wait. */
    const pastReplyWait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });

    /**
     * A golden's drawing (structure43 unless `transcript` says otherwise) in the window on the module
     * transport, each session's worker answering as `answers` says for that session (the last entry
     * for every later one). Returns the workers in the order the sessions started them, where the
     * window draws atom 0, and the drawn molecule with its projection.
     */
    async function mountOnScriptedModule(answers: Answer[], transcript: (typeof TRANSCRIPTS)[number] = "structure43") {
      const golden = readEngine3dGolden(RELEASE_NATIVES[0], transcript);
      const create = golden.requests[0].request as Engine3DCreateSessionRequest;
      const { atomIdByMolfileIndex: goldenIds, coords3dByAtomId: goldenSeed } = create.input;
      const drawn = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, create.input.molfile, "molfile-v2000");
      const drawnMolecule = getSelectedMolecule(drawn)!;
      const seed = Float64Array.from(goldenIds.flatMap(id => {
        const point = goldenSeed![id];
        return [point.x, point.y, point.z];
      }));
      const initial = attachSpin3dModelFromConformer(drawn, drawnMolecule.id, { coords3d: seed, orientation });
      const molecule = getSelectedMolecule(initial)!;
      const ids = molecule.atoms.map(atom => atom.id);
      const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
      const placement = {
        centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
        centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
        scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
      };
      const grab = projectSpin(seed, pairs, orientation, placement).atoms[0];

      await act(async () => root.render(createElement(MainWindow, {
        initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
        initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
      })));
      page().getBoundingClientRect = () => rectFor(initial);
      const workers: ScriptedModuleWorker[] = [];
      setEngine3dTransportForTesting(createEngine3dModuleTransport({
        workerFactory: () => {
          const worker = new ScriptedModuleWorker(answers[Math.min(workers.length, answers.length - 1)]);
          workers.push(worker);
          scriptedWorkers.push(worker);
          return worker as unknown as Worker;
        },
        log: () => {}
      }));
      /** Opens Interactive 3D and, unless `ready` is false, waits until its session is ready. */
      const open = async (ready = true) => {
        await command("structure.openInteractive3d");
        if (ready) await eventually(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
        const svg = overlay()!;
        expect(svg).toBeTruthy();
        svg.getBoundingClientRect = () => rectFor(initial);
        return svg;
      };
      return { workers, grab, open, molecule, seed, pairs, placement };
    }

    /** Presses atom 0 and pulls it once; resolves when the window has sent that updateDrag. */
    async function pull(svg: SVGSVGElement, worker: ScriptedModuleWorker, grab: { sx: number; sy: number }) {
      await act(async () => pointer(svg, "pointerdown", grab.sx, grab.sy));
      await eventually(() => expect(worker.requestTypes()).toContain("beginDrag"));
      await act(async () => pointer(svg, "pointermove", grab.sx + 3, grab.sy - 4));
      await eventually(() => expect(worker.requestTypes()).toContain("updateDrag"));
    }

    it("Esc during a pull that has not answered ends the worker at once and drops the pull", async () => {
      const { workers, grab, open } = await mountOnScriptedModule([answering(["updateDrag"])]);
      const svg = await open();
      await pull(svg, workers[0], grab);

      await escape();
      // No timer has run since the Esc: the close did not wait behind the pull in the queue.
      expect(workers[0].terminated).toBe(1);
      expect(overlay()).toBeNull();
      expect(status()).toContain(canceled);
      // The engine was busy, so stop alone ended it: no dispose, nothing after the pull.
      expect(workers[0].sentAtTermination).toEqual(["createSession", "beginDrag", "updateDrag"]);

      // The pull's answer never comes; its call returns with the ended session and changes nothing.
      await pastReplyWait();
      expect(status()).toContain(canceled);
      expect(overlay()).toBeNull();
      expect(workers[0].requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag"]);
      expect(workers).toHaveLength(1);
    }, 60_000);

    it("Esc during a settle that never answers ends the worker at once; the next session's first pull does not wait on it", async () => {
      const { workers, grab, open } = await mountOnScriptedModule([answering(["endDrag"]), answering()]);
      let svg = await open();
      await pull(svg, workers[0], grab);
      await eventually(() => expect(status()).toContain(interactive3dPhaseLabel("pulling")));
      await act(async () => pointer(svg, "pointerup", grab.sx + 3, grab.sy - 4));
      await eventually(() => expect(workers[0].requestTypes()).toContain("endDrag"));

      await escape();
      expect(workers[0].terminated).toBe(1);
      expect(overlay()).toBeNull();
      expect(status()).toContain(canceled);
      expect(workers[0].sentAtTermination).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]);

      // A new session, and its first pull at once: the canceled settle (which its own 2 s bound
      // would otherwise have held for) holds neither the press nor the window's queue.
      svg = await open();
      expect(workers).toHaveLength(2);
      const pressedAt = performance.now();
      await act(async () => pointer(svg, "pointerdown", grab.sx, grab.sy));
      await eventually(() => expect(workers[1].requestTypes()).toContain("beginDrag"));
      expect(performance.now() - pressedAt).toBeLessThan(1_000);
      await act(async () => pointer(svg, "pointermove", grab.sx + 3, grab.sy - 4));
      await eventually(() => expect(workers[1].requestTypes()).toContain("updateDrag"));
      expect(performance.now() - pressedAt).toBeLessThan(1_000);
      expect(workers[1].terminated).toBe(0);

      // The closed session's settle never changes the window, now the new session's.
      await pastReplyWait();
      expect(status()).not.toContain(canceled);
      expect(status()).not.toMatch(/failed|kept the last valid geometry/);
      expect(workers[0].requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]);

      // The new session's pull ends as any does: its release sends the endDrag.
      await act(async () => pointer(svg, "pointerup", grab.sx + 3, grab.sy - 4));
      await eventually(() => expect(workers[1].requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
    }, 60_000);

    it("Esc during a start that never answers ends the worker at once; the next start does not wait on it", async () => {
      const { workers, open } = await mountOnScriptedModule([answering(["createSession"]), answering()]);
      await open(false);
      await eventually(() => {
        expect(workers).toHaveLength(1);
        expect(workers[0].requestTypes()).toEqual(["createSession"]);
      });
      expect(status()).not.toContain(interactive3dPhaseLabel("ready"));

      await escape();
      // Without the window's signal the start would have held its worker until the 12 s deadline.
      expect(workers[0].terminated).toBe(1);
      expect(overlay()).toBeNull();
      expect(status()).toContain(canceled);

      // The abandoned start fails quietly: Esc's status stays.
      await pastReplyWait();
      expect(status()).toContain(canceled);
      expect(status()).not.toMatch(/failed|timed out/);

      await open();
      expect(workers).toHaveLength(2);
      expect(workers[1].terminated).toBe(0);
      expect(workers[0].requestTypes()).toEqual(["createSession"]);
    }, 60_000);

    // The Windows report on 5cbfa527: a pull the stereo guard blocked after a reseed mid-drag
    // (createSession, ready, initial-relax, beginDrag, and no updateDrag after it) was released with no
    // endDrag. The engine kept holding the drag, the session kept ignoring its frames, and every later
    // flatten checked that stale geometry.
    describe("a pull the stereo guard blocks", () => {
      const moved = (coords: ModuleCoords, at: (point: Engine3DCoordinate) => Engine3DCoordinate): ModuleCoords =>
        Object.fromEntries(Object.entries(coords).map(([id, point]) => [id, at(point)]));

      /**
       * The report's pull on the module protocol. Every frame is the latest createSession's seed,
       * except: the first updateDrag answers with the seed's mirror image (rejected once: the next move
       * reseeds), the beginDrag that reseed sends answers with the mirror image again (rejected twice:
       * the tug is blocked), and the settle is the seed moved 0.05 Å along x (accepted, and told apart
       * from every earlier frame). `rejectedBegins` lists the beginDrags (from 1) answered with the
       * mirror image; the third is the one the release's restart sends.
       */
      function guardedPull(rejectedBegins: readonly number[] = [2]) {
        let revision = 0;
        let coords: ModuleCoords | undefined;
        let begins = 0;
        const script: { settled?: ModuleCoords; answer: Answer } = {
          answer: request => {
            const line = (body: object) => JSON.stringify({
              protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId, ...body
            });
            const ok = line({ type: "response", ok: true, result: { sessionId: "session" } });
            const frame = (reason: string, at = coords) => line({
              type: "event", eventType: "coordinatesChanged", reason, coordinateRevision: ++revision, coords3dByAtomId: at
            });
            const mirrored = () => moved(coords!, point => ({ ...point, z: -point.z }));
            switch (request.type) {
              case "createSession":
                coords = request.input?.coords3dByAtomId;
                return [ok, line({
                  type: "event", eventType: "ready", coordinateRevision: revision, coords3dByAtomId: coords,
                  capabilities: { headlessPhysics: true, worldSpaceDrag: true, frontendRendering: true, autoOptimize: true, forceField: "UFF" }
                }), frame("initial-relax")];
              case "beginDrag":
                begins += 1;
                return rejectedBegins.includes(begins) ? [ok, frame("drag", mirrored())] : [ok];
              case "updateDrag":
                return [ok, frame("drag", mirrored())];
              case "endDrag":
                script.settled = moved(coords!, point => ({ ...point, x: point.x + 0.05 }));
                return [ok, frame("settle", script.settled)];
              default:
                return [ok];
            }
          }
        };
        return script;
      }

      async function releaseBlockedPullThenRotateAndFlatten(rejectedBegins?: readonly number[]) {
        const script = guardedPull(rejectedBegins);
        const { workers, grab, open, molecule, seed, pairs, placement } = await mountOnScriptedModule([script.answer], "stereo");
        const originalStereo = stereoDescriptors(molecule);
        expect(originalStereo.centers.some(center => center.isStereoCenter)).toBe(true);
        const projected = projectSpin(seed, pairs, orientation, placement).atoms;
        const svg = await open();
        expect(workers).toHaveLength(1);
        const worker = workers[0];

        // The pull: its first move is rejected once, its next reseeds mid-drag and is blocked.
        await act(async () => pointer(svg, "pointerdown", grab.sx, grab.sy));
        await eventually(() => expect(worker.requestTypes()).toEqual(["createSession", "beginDrag"]));
        await act(async () => pointer(svg, "pointermove", grab.sx + 3, grab.sy - 4));
        await eventually(() => expect(worker.requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag"]));
        await act(async () => pointer(svg, "pointermove", grab.sx + 30, grab.sy - 40));
        await eventually(() => {
          expect(worker.requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag", "createSession", "beginDrag"]);
          expect(status()).toBe("Interactive 3D kept the last valid geometry because the stereocenter at C2 would invert.");
        });
        // Blocked: a further move sends nothing.
        await act(async () => pointer(svg, "pointermove", grab.sx + 60, grab.sy - 80));
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
        expect(worker.requestTypes()).toHaveLength(5);

        // The release ends the drag on the live session: it restarts from the last valid frame, and
        // the beginDrag and endDrag after it settle there, even when the guard rejects that beginDrag's
        // frame. The guard's message stays until the next press.
        await act(async () => pointer(svg, "pointerup", grab.sx + 60, grab.sy - 80));
        await eventually(() => expect(worker.requestTypes()).toEqual(["createSession", "beginDrag", "updateDrag",
          "createSession", "beginDrag", "createSession", "beginDrag", "endDrag"]));
        // The session holds no drag: nothing it began is left without its endDrag.
        expect(holdsADrag(worker.requestTypes())).toBe(false);
        expect(worker.terminated).toBe(0);
        expect(workers).toHaveLength(1);
        const lines = worker.posted.flatMap(message => message.kind === "lines" ? message.lines.map(line => JSON.parse(line) as ModuleMessage) : []);
        const creates = lines.filter(request => request.type === "createSession");
        // The release's restart is seeded with the last frame the guard accepted: the reseed's own.
        expect(creates[2].input?.coords3dByAtomId).toEqual(creates[1].input?.coords3dByAtomId);
        expect(script.settled).toBeDefined();

        // A rotation then turns the view.
        const box = { x: molecule.x, y: molecule.y, width: molecule.width, height: molecule.height };
        const hitRadius = 0.5 * placement.scale * Math.min(...pairs.map(([a, b]) => Math.hypot(
          seed[3 * a] - seed[3 * b], seed[3 * a + 1] - seed[3 * b + 1], seed[3 * a + 2] - seed[3 * b + 2])));
        let press = { x: box.x, y: box.y, clearance: -Infinity };
        for (let gx = box.x - 10; gx <= box.x + box.width + 10; gx += 2) {
          for (let gy = box.y - 10; gy <= box.y + box.height + 10; gy += 2) {
            const clearance = Math.min(...projected.map(atom => Math.hypot(atom.sx - gx, atom.sy - gy)));
            if (clearance > press.clearance) press = { x: gx, y: gy, clearance };
          }
        }
        expect(press.clearance).toBeGreaterThan(Math.max(6, hitRadius) + 4);
        const viewBefore = svg.innerHTML;
        await act(async () => pointer(svg, "pointerdown", press.x, press.y));
        for (let step = 1; step <= 4; step += 1) {
          await act(async () => pointer(svg, "pointermove", press.x + 8 * step, press.y + 3 * step));
          await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        }
        await act(async () => pointer(svg, "pointerup", press.x + 32, press.y + 12));
        await eventually(() => expect(svg.innerHTML).not.toBe(viewBefore));
        // The press cleared the guard's message: the session is ready again, not held in a pull or a settle.
        expect(status()).toContain(interactive3dPhaseLabel("ready"));
        // Rotating is the view's alone: the session was sent nothing for it.
        expect(worker.requestTypes()).toHaveLength(8);

        // The flatten, from that view, commits with the drawing's stereo and the settled geometry.
        await act(async () => {
          pointer(svg, "pointerdown", 20, 20);
          pointer(svg, "pointerup", 20, 20);
        });
        await eventually(() => expect(overlay()).toBeNull());
        expect(status()).toContain("Flattened");
        const flattened = getSelectedMolecule(snapshot())!;
        expect(stereoDescriptors(flattened)).toEqual(originalStereo);
        const coords = spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)!;
        flattened.atoms.forEach((atom, i) => {
          expect({ x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] }).toEqual(script.settled![atom.id]);
        });
      }

      it("the release ends the drag on the live session; the view then rotates and flattens with stereo kept", async () => {
        await releaseBlockedPullThenRotateAndFlatten();
      }, 60_000);

      // Review of round 3: the release's restart sends a beginDrag, and when the guard rejected that
      // beginDrag's frame the release returned before its endDrag. The engine kept holding the drag
      // (the Windows hands-on trace stopped at exactly that block).
      it("the release ends the drag even when the guard rejects its restart's beginDrag; the view then rotates and flattens with stereo kept", async () => {
        await releaseBlockedPullThenRotateAndFlatten([2, 3]);
      }, 60_000);
    });
  });
});
