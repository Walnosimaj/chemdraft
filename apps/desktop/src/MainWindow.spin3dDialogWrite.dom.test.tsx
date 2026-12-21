// @vitest-environment jsdom
// Design C (spinhandle round 4), item 1's dialog route: a dialog write lands while Spin 3D is open as it does
// without Spin, and the overlay closes first, without flattening, saying so. The dialog here is the native
// Adjust Arrangement Spacing window (a desktop dialog: the transport is mocked and the runtime reads as desktop),
// whose Save moves the spun molecule with the others. Dialog writes were gated only by `isSnapshotSessionActive`,
// which does not count Spin, so before round 4 this edited the hidden drawing and the flatten then refused.
// On macOS and Windows (the shortcutPlatform prop).
import { applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { saveCompoundLayoutSettings } from "./compoundLayoutSettings";
import type { DialogDelivery } from "./dialogs/dialogTransport";
import { dialogEnvelope, type DialogMessage, type DialogSnapshot } from "./dialogs/dialogProtocol";
import { arrangeSelectedDocumentObjects, attachSpin3dModelFromConformer, createNativeSingleBondMolecule, createPhase4Document,
  selectDocumentObjects } from "./documentWorkflow";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { spin3dViewClosedByEditStatus } from "./interactive3dStatus";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

const native = vi.hoisted(() => ({ receive: undefined as ((delivery: DialogDelivery) => void) | undefined,
  snapshot: undefined as DialogSnapshot | undefined, publish: vi.fn(), close: vi.fn() }));
// Records every close message the edit-close hook sets (it is batched with the action's own status).
vi.mock("./interactive3dStatus", async original => {
  const actual = await original<typeof import("./interactive3dStatus")>();
  return { ...actual, spin3dViewClosedByEditStatus: vi.fn(actual.spin3dViewClosedByEditStatus) };
});
vi.mock("./dialogs/dialogTransport", () => ({ nativeDialogTransport: {
  subscribe: async (receive: typeof native.receive) => { native.receive = receive; return () => { native.receive = undefined; }; },
  open: async (snapshot: DialogSnapshot) => {
    native.snapshot = snapshot;
    return { hostId: "opaque", windowLabel: `dialog-main-${snapshot.dialogKind}-1` };
  },
  publish: native.publish, close: native.close
} }));
// With the desktop runtime on, MainWindow reconciles its native toolset windows at startup. Unmocked, the
// window list has no Tauri to call and rejects; after its retries (~0.4 s) the reconcile posts "Native toolset
// windows unavailable" over the status line.
vi.mock("./window-manager", async original => ({ ...await original<typeof import("./window-manager")>(), isDesktopRuntime: () => true,
  listToolsetWindowStates: async () => [] }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const CLOSED = "Spin 3D closed without flattening: the drawing changed";
const STALE = "Couldn't flatten: the drawing changed while Spin 3D was open. Reopen Spin 3D and try again.";

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

/** Three ethanes arranged in a circle; the first has a 3D model and is the only one selected (Spin 3D opens on a
 *  single selected molecule). */
function arrangedDrawing(): { document: ChemDraftDocument; spunId: string } {
  let source = createPhase4Document("Spacing under Spin");
  for (let i = 0; i < 3; i += 1) {
    source = applyPatches(source, [{ op: "addObject", pageId: source.pages[0].id,
      object: createNativeSingleBondMolecule(source, { x: 200 + i * 100, y: 300 }) }]);
  }
  const ids = source.pages[0].objects.map(object => object.id);
  source = selectDocumentObjects(source, source.pages[0].id, ids);
  source = arrangeSelectedDocumentObjects(source, "circle", { gap: 100 }).document;
  const spun = source.pages[0].objects[0] as MoleculeObject;
  const coords3d = Float64Array.from(spun.atoms.flatMap(atom => [(atom.x - 300) / 20, (300 - atom.y) / 20, 0]));
  source = attachSpin3dModelFromConformer(source, spun.id, { coords3d, orientation: quatFromAxisAngle([0, 0, 1], 0) });
  return { document: selectDocumentObjects(source, source.pages[0].id, [spun.id]), spunId: spun.id };
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

describe.each(["macos", "windows"] as const)("a dialog write while Spin 3D is open on %s", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let statusLog: string[];
  let observer: MutationObserver | undefined;
  let actEnvironment: { had: boolean; value?: boolean };
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  beforeEach(() => {
    vi.mocked(spin3dViewClosedByEditStatus).mockClear();
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.spyOn(window, "focus").mockImplementation(() => {});
    native.snapshot = undefined;
    native.publish.mockReset().mockResolvedValue(undefined);
    native.close.mockReset().mockResolvedValue(undefined);
    saveCompoundLayoutSettings({ enabled: true });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    statusLog = [];
  });
  afterEach(async () => {
    observer?.disconnect();
    observer = undefined;
    await act(async () => root.unmount());
    container.remove();
    saveCompoundLayoutSettings({ enabled: false });
    Element.prototype.setPointerCapture = captureMethods.set;
    Element.prototype.releasePointerCapture = captureMethods.release;
    Element.prototype.hasPointerCapture = captureMethods.has;
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const closeStatuses = () => vi.mocked(spin3dViewClosedByEditStatus).mock.results.map(result => result.value as string);
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const settle = async () => { for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); }); };
  async function deliver(type: "ready" | "action", data: object) {
    const label = "dialog-main-arrangementSpacing-1";
    await act(async () => native.receive!({ senderWindowId: label, windowLabel: label,
      message: { ...dialogEnvelope(native.snapshot!), requestId: crypto.randomUUID(), type, data } as DialogMessage }));
    await settle();
  }
  /** Select All, then Adjust Spacing saved at 80%: the dialog route, run the same way with Spin open or not. */
  async function spacingDialogSave() {
    await command("edit.selectAll");
    await command("layout.adjustArrangementSpacing");
    await vi.waitFor(() => expect(native.snapshot).toMatchObject({ dialogKind: "arrangementSpacing" }));
    await deliver("ready", {});
    await deliver("action", { action: "apply", percent: 80 });
    native.snapshot = undefined;
  }

  async function openSpin(): Promise<SVGSVGElement> {
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(snapshot());
    return svg;
  }

  // Reopening Spin after the Undo is left out here: the Undo restores Select All, and Spin 3D opens on a single
  // selected molecule. MainWindow.spin3dEditGuard checks the reopen and flatten after every other route.
  it("Adjust Spacing's Save lands, closes Spin 3D and says so; one Undo undoes it", async () => {
    const { document: initial, spunId } = arrangedDrawing();
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rectFor(initial);
    observer = new MutationObserver(() => { const text = status(); if (statusLog.at(-1) !== text) statusLog.push(text); });
    observer.observe(container, { subtree: true, childList: true, characterData: true });

    const svg = await openSpin();
    const before = snapshot();
    await spacingDialogSave();
    expect(svg.isConnected).toBe(false);
    expect(overlay()).toBeNull();
    expect(closeStatuses()).toContain(CLOSED);
    const withSpin = snapshot();
    expect(withSpin.pages).not.toEqual(before.pages);
    expect(withSpin.pages[0].objects.find(object => object.id === spunId)).not.toEqual(
      before.pages[0].objects.find(object => object.id === spunId));

    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);

    // The same route without Spin lands the same drawing.
    await spacingDialogSave();
    expect(snapshot().pages).toEqual(withSpin.pages);
    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);

    expect(statusLog.some(text => text.includes(STALE))).toBe(false);
  });
});
