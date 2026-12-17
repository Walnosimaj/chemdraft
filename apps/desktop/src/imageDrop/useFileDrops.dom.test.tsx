// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeDocument, type ChemDraftDocument, type GraphicObject } from "@chemdraft/chem-core";
import { nativePathBasename } from "../documentWindow/files/nativePaths";
import { createPhase4Document, insertNativeSingleBondMolecule, type createNativeSavePayload } from "../documentWorkflow";
import { createPluginWriteGate, PLUGIN_WRITE_MAX_WAIT_MS } from "../plugins/applyPluginDocumentPatch";
import { DOCUMENT_FILE_DROP_EVENT, DOCUMENT_FILE_DROP_MISSED_EVENT } from "./dropPosition";
import { pngBytes } from "./testFixtures";
import { useFileDrops, type FileDropHost } from "./useFileDrops";

const native = vi.hoisted(() => ({
  desktop: false,
  events: new Map<string, (payload: unknown) => void>(),
  /** Every listen and unlisten, by event name, in order. */
  subscriptions: [] as string[],
  files: new Map<string, Uint8Array>(),
  stat: vi.fn<(path: string) => Promise<{ size: number }>>(),
  /** When set, a native read waits for it: a slow disk. */
  gate: undefined as Promise<void> | undefined
}));

// jsdom has no canvas: the webview decoder is replaced by one returning a real 1 × 1 PNG.
vi.mock("./rasterDecode", async (original) => {
  const { pngBytes: png } = await import("./testFixtures");
  const browserRasterToPng = vi.fn(async () => ({ png: png(), width: 1, height: 1, sourceWidth: 1, sourceHeight: 1, downscaled: false }));
  // The PNG and SVG decode checks: jsdom cannot decode, so every picture decodes.
  const browserDecodeCheck = vi.fn(async () => ({ width: 1, height: 1 }));
  // No picture dropped here is longer than the side cap a kept JPEG has.
  const browserRasterToJpeg = vi.fn(async () => { throw new Error("jsdom has no canvas to scale a JPEG on."); });
  return { ...await original<typeof import("./rasterDecode")>(),
    browserRasterToPng, browserDecodeCheck, browserRasterToJpeg,
    browserImageDecoders: { rasterToPng: browserRasterToPng, rasterToJpeg: browserRasterToJpeg, decodeCheck: browserDecodeCheck } };
});
vi.mock("../window-manager", async (original) => ({
  ...await original<typeof import("../window-manager")>(),
  isDesktopRuntime: () => native.desktop
}));
vi.mock("../window-manager/tauriEvents", async (original) => {
  const listen = async (name: string, handler: (event: { payload: unknown }) => void) => {
    const callback = (payload: unknown) => handler({ payload });
    native.events.set(name, callback);
    native.subscriptions.push(`listen ${name}`);
    return () => {
      native.subscriptions.push(`unlisten ${name}`);
      if (native.events.get(name) === callback) native.events.delete(name);
    };
  };
  return { ...await original<typeof import("../window-manager/tauriEvents")>(), listenTauriEvent: listen, listenCurrentWindowEvent: listen };
});
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn(async () => null)
}));
vi.mock("@tauri-apps/plugin-fs", async (original) => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(),
  stat: native.stat,
  readFile: async (path: string) => native.files.get(path)!,
  open: async (path: string) => {
    const bytes = native.files.get(path)!;
    let offset = 0;
    return {
      read: async (buffer: Uint8Array) => {
        await native.gate;
        const count = Math.min(buffer.length, bytes.length - offset);
        buffer.set(bytes.subarray(offset, offset + count));
        offset += count;
        return count;
      },
      close: async () => {}
    };
  }
}));

type DropFile = { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };

function dropFile(name: string, bytes: Uint8Array, size = bytes.length): DropFile & { reads: () => number } {
  let reads = 0;
  return { name, size, reads: () => reads, arrayBuffer: async () => { reads += 1; return bytes.slice().buffer as ArrayBuffer; } };
}

const documentFile = (title: string) => {
  const bytes = new TextEncoder().encode(serializeDocument(createPhase4Document(title)));
  return dropFile(`${title}.chemdraft`, bytes);
};

/** How long a drop may take on a loaded runner before a positive assertion gives up. */
const DROP_WAIT_MS = 10_000;

function slowPicture() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const file: DropFile = { name: "slow.png", size: pngBytes().length, arrayBuffer: async () => { await gate; return pngBytes().buffer as ArrayBuffer; } };
  return { file, release };
}

function Harness({ host }: { host: FileDropHost }) {
  useFileDrops(host);
  return null;
}

/** The host a document window would pass, as plain mutable objects the rows change between steps. */
function fakeHost() {
  const closed = new Set<string>();
  const documentRef = { current: createPhase4Document("Drop target") };
  const host = {
    activeDocumentTabIdRef: { current: "tab-a" },
    documentIdentityRef: { current: 0 },
    mountedRef: { current: true },
    quitInteractionRef: { current: false as boolean },
    closeTabPromptRef: { current: undefined as unknown },
    documentSessionHydratedRef: { current: true as boolean },
    pageFitPendingRef: { current: 0 },
    tableCellEditorRef: { current: null as unknown },
    activeAtomLabelEditRef: { current: undefined as unknown },
    activeTextEditObjectIdRef: { current: undefined as string | undefined },
    canvasRegionRef: { current: null as HTMLElement | null },
    pageRef: { current: null as HTMLElement | null },
    viewportRef: { current: { scale: 1 } },
    documentRef,
    savePayloadCacheRef: { current: new WeakMap<ChemDraftDocument, ReturnType<typeof createNativeSavePayload>>() },
    RULER_THICKNESS: 32,
    nativePathBasename,
    setStatus: vi.fn<(status: string) => void>(),
    setTabStatus: vi.fn((tabId: string, _message: string) => !closed.has(tabId)),
    viewportCentrePagePoint: () => ({ x: 300, y: 200 }),
    commitDocumentChangeWithPageFit: vi.fn<FileDropHost["commitDocumentChangeWithPageFit"]>((update) => {
      documentRef.current = update(documentRef.current);
      return true;
    }),
    resetPasteUiState: vi.fn(),
    canvasWriteGate: (() => undefined) as FileDropHost["canvasWriteGate"],
    openDocumentBatch: vi.fn<FileDropHost["openDocumentBatch"]>(async () => undefined),
    openDroppedDocumentPaths: vi.fn<FileDropHost["openDroppedDocumentPaths"]>(async () => undefined)
  } satisfies FileDropHost;
  return { host, closed };
}

type Host = ReturnType<typeof fakeHost>["host"];

const LEFT = "\"slow.png\" was not inserted: the document of the drop is no longer the active tab; try the drop again.";
const READING = "Reading the dropped picture…";
const a = (message: string) => ["tab-a", message];
const b = (message: string) => ["tab-b", message];

describe("useFileDrops through a fake host", { timeout: 30_000 }, () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    native.desktop = false;
    native.events.clear();
    native.subscriptions.length = 0;
    native.files.clear();
    native.stat.mockReset();
    native.gate = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(host: FileDropHost) {
    await act(async () => root.render(<Harness host={host} />));
    await settle();
  }

  async function settle() {
    await act(async () => { for (let index = 0; index < 30; index += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
  }

  /** Settles until `assertion` holds: a drop finishes on its own clock (the write gate polls on a real timer). */
  async function eventually(assertion: () => void) {
    await vi.waitFor(async () => { await settle(); assertion(); }, { timeout: DROP_WAIT_MS, interval: 0 });
  }

  async function browserDrop(files: DropFile[]) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files, types: ["Files"] } });
    await act(async () => { window.dispatchEvent(event); });
    await settle();
    return event;
  }

  async function nativeDrop(paths: string[]) {
    await act(async () => { native.events.get(DOCUMENT_FILE_DROP_EVENT)!({ paths }); });
    await settle();
  }

  function nativeFile(path: string, bytes: Uint8Array) {
    native.files.set(path, bytes);
    native.stat.mockImplementation(async file => ({ size: native.files.get(file)?.length ?? 0 }));
  }

  const center = (object: GraphicObject) => ({ x: object.x + object.width / 2, y: object.y + object.height / 2 });

  it("commits a drop of two pictures once, as one Insert Image entry through the commit it is given", async () => {
    const { host } = fakeHost();
    host.documentRef.current = insertNativeSingleBondMolecule(createPhase4Document("Drop target"), { x: 120, y: 120 });
    const molecule = structuredClone(host.documentRef.current.pages[0]!.objects[0]!);
    expect(molecule.type).toBe("molecule");
    if (molecule.type !== "molecule") return;
    expect(molecule.atoms.map(atom => [atom.element, atom.formalCharge])).toEqual([["C", 0], ["C", 0]]);
    expect(molecule.bonds.map(bond => bond.order)).toEqual(["single"]);
    await mount(host);
    await browserDrop([dropFile("a.png", pngBytes()), dropFile("b.png", pngBytes())]);
    await eventually(() => expect(host.commitDocumentChangeWithPageFit).toHaveBeenCalledTimes(1));
    expect(host.commitDocumentChangeWithPageFit).toHaveBeenCalledWith(expect.any(Function), "Insert Image", undefined, undefined,
      { kind: "preserve", operation: "paste" });
    expect(host.resetPasteUiState).toHaveBeenCalledTimes(1);
    const after = host.documentRef.current;
    const objects = after.pages[0]!.objects;
    expect(objects).toHaveLength(3);
    expect(objects.find(object => object.id === molecule.id)).toEqual(molecule);
    const pictures = objects.filter((object): object is GraphicObject => object.type === "graphic" && object.graphicKind === "image");
    expect(pictures).toHaveLength(2);
    const first = pictures.find(picture => center(picture).x === 300 && center(picture).y === 200);
    const second = pictures.find(picture => center(picture).x === 324 && center(picture).y === 224);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(after.selection.objectIds).toEqual([first!.id, second!.id]);
    expect(host.setTabStatus.mock.calls).toEqual([
      a("Reading 2 dropped pictures…"), a("Inserted 2 pictures (a.png, b.png)"), a("Inserted 2 pictures (a.png, b.png)")
    ]);
  });

  it.each([
    { change: "document is replaced", apply: (host: ReturnType<typeof fakeHost>) => { host.host.documentIdentityRef.current = 1; },
      calls: [a(READING), a(LEFT), a(LEFT)] },
    { change: "tab is left", apply: (host: ReturnType<typeof fakeHost>) => {
      host.host.activeDocumentTabIdRef.current = "tab-b"; host.host.documentIdentityRef.current = 1;
    }, calls: [a(READING), a(LEFT), b(LEFT)] },
    { change: "tab is closed", apply: (host: ReturnType<typeof fakeHost>) => {
      host.host.activeDocumentTabIdRef.current = "tab-b"; host.host.documentIdentityRef.current = 1; host.closed.add("tab-a");
    }, calls: [a(READING), a(LEFT), b(LEFT), b(LEFT)] }
  ])("refuses to commit when the $change before the read finishes", async ({ apply, calls }) => {
    const fake = fakeHost();
    const slow = slowPicture();
    try {
      await mount(fake.host);
      await browserDrop([slow.file]);
      apply(fake);
      slow.release();
      await eventually(() => expect(fake.host.setTabStatus.mock.calls).toEqual(calls));
    } finally {
      slow.release();
    }
    await settle();
    expect(fake.host.setTabStatus.mock.calls).toEqual(calls);
    expect(fake.host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
    expect(fake.host.resetPasteUiState).not.toHaveBeenCalled();
  });

  it("holds a later drop behind a slow drop whose tab closed: the later drop is not read until the slow one ends (audit-d8, defect, pinned)", async () => {
    const { host, closed } = fakeHost();
    const slow = slowPicture();
    const fast = dropFile("fast.png", pngBytes());
    try {
      await mount(host);
      await browserDrop([slow.file]);
      host.activeDocumentTabIdRef.current = "tab-b";
      host.documentIdentityRef.current = 1;
      closed.add("tab-a");
      await browserDrop([fast]);
      await settle();
      await settle();
      // PINS BUG (audit-d8): a later drop waits behind a dead drop's read
      expect(fast.reads()).toBe(0);
      expect(host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
      expect(host.setTabStatus.mock.calls).toEqual([a(READING)]);
      slow.release();
      await eventually(() => expect(host.commitDocumentChangeWithPageFit).toHaveBeenCalledTimes(1));
    } finally {
      slow.release();
    }
    await eventually(() => expect(host.setTabStatus).toHaveBeenCalledTimes(7));
    expect(fast.reads()).toBe(1);
    expect(host.setTabStatus.mock.calls).toEqual([
      a(READING), a(LEFT), b(LEFT), b(LEFT), b(READING), b("Inserted picture fast.png"), b("Inserted picture fast.png")
    ]);
  });

  it.each([
    { guard: "quitting", set: (host: Host) => { host.quitInteractionRef.current = true; },
      reason: "ChemDraft is quitting." },
    { guard: "restored documents load", set: (host: Host) => { host.documentSessionHydratedRef.current = false; },
      reason: "the restored documents are still loading; try the drop again in a moment." },
    { guard: "the page size question is open", set: (host: Host) => { host.pageFitPendingRef.current = 1; },
      reason: "answer the page size question first." },
    { guard: "the table cell editor is open", set: (host: Host) => { host.tableCellEditorRef.current = {}; },
      reason: "finish editing the table cell first." },
    { guard: "the atom label editor is open", set: (host: Host) => { host.activeAtomLabelEditRef.current = {}; },
      reason: "finish editing the atom label first." },
    { guard: "the text editor is open", set: (host: Host) => {
      host.activeTextEditObjectIdRef.current = "text-1";
    }, reason: "finish editing the text first." }
  ])("refuses a picture at drop time, unread, while $guard", async ({ set, reason }) => {
    const { host } = fakeHost();
    set(host);
    await mount(host);
    const file = dropFile("a.png", pngBytes());
    await browserDrop([file]);
    await settle();
    expect(file.reads()).toBe(0);
    expect(host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
    const message = "\"a.png\" was not inserted: " + reason;
    expect(host.setTabStatus.mock.calls).toEqual([a(message), a(message)]);
  });

  it("ignores a drop while the close-tab question is open, on both routes", async () => {
    const { host } = fakeHost();
    host.closeTabPromptRef.current = {};
    native.desktop = true;
    nativeFile("C:\\Drops\\n.png", pngBytes());
    await mount(host);
    expect(native.events.has(DOCUMENT_FILE_DROP_EVENT)).toBe(true);
    const file = dropFile("a.png", pngBytes());
    const event = await browserDrop([file]);
    expect(event.defaultPrevented).toBe(true);
    expect(file.reads()).toBe(0);
    await nativeDrop(["C:\\Drops\\n.png"]);
    await settle();
    expect(native.stat).not.toHaveBeenCalled();
    expect(host.setTabStatus).not.toHaveBeenCalled();
    expect(host.setStatus).not.toHaveBeenCalled();
    expect(host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
  });

  it("hands a drop of documents alone to the open path, with no status and no commit", async () => {
    const { host } = fakeHost();
    native.desktop = true;
    await mount(host);
    const file = documentFile("First");
    await browserDrop([file]);
    await eventually(() => expect(host.openDocumentBatch).toHaveBeenCalledTimes(1));
    const requests = host.openDocumentBatch.mock.calls[0]![0];
    expect(requests).toHaveLength(1);
    expect(Object.keys(requests[0]!).sort()).toEqual(["contents", "displayName"]);
    expect(typeof requests[0]!.contents).toBe("function");
    expect(requests[0]!.displayName).toBe("First.chemdraft");
    expect(file.reads()).toBe(0);
    await nativeDrop(["C:\\Drops\\First.chemdraft"]);
    await eventually(() => expect(host.openDroppedDocumentPaths).toHaveBeenCalledTimes(1));
    expect(host.openDroppedDocumentPaths).toHaveBeenCalledWith(["C:\\Drops\\First.chemdraft"]);
    expect(host.setTabStatus).not.toHaveBeenCalled();
    expect(host.setStatus).not.toHaveBeenCalled();
    expect(host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
  });

  it("waits at the write gate it is given, and words a gate timeout as the drop's own refusal", async () => {
    const { host } = fakeHost();
    let busy = true;
    let clock = 0;
    const gate = createPluginWriteGate({ isGestureActive: () => busy, pollMs: 5, now: () => clock });
    host.canvasWriteGate = () => gate;
    try {
      await mount(host);
      await browserDrop([dropFile("a.png", pngBytes())]);
      await eventually(() => expect(gate.pending()).toBe(1));
      expect(host.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
      expect(host.setTabStatus.mock.calls).toEqual([a(READING)]);
      busy = false;
      await act(async () => { gate.flush(); });
      await eventually(() => expect(host.commitDocumentChangeWithPageFit).toHaveBeenCalledTimes(1));
      await eventually(() => expect(host.setTabStatus.mock.calls.at(-1)).toEqual(a("Inserted picture a.png")));
      busy = true;
      await browserDrop([dropFile("b.png", pngBytes())]);
      await eventually(() => expect(gate.pending()).toBe(1));
      clock += PLUGIN_WRITE_MAX_WAIT_MS;
      await act(async () => { gate.flush(); });
      await eventually(() => expect(host.setTabStatus.mock.calls.at(-1)).toEqual(
        a("\"b.png\" was not inserted: the canvas stayed busy with another edit; try the drop again.")));
      expect(host.commitDocumentChangeWithPageFit).toHaveBeenCalledTimes(1);
    } finally {
      gate.dispose();
    }
  });

  it("registers each listener once, calls the latest native handler, and removes every listener on unmount", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const adds = () => added.mock.calls.filter(([type]) => type === "drop").length;
    const removes = () => removed.mock.calls.filter(([type]) => type === "drop").length;
    const { host: host1 } = fakeHost();
    native.desktop = true;
    nativeFile("C:\\Drops\\n.png", pngBytes());
    await mount(host1);
    expect(native.subscriptions).toEqual([`listen ${DOCUMENT_FILE_DROP_EVENT}`, `listen ${DOCUMENT_FILE_DROP_MISSED_EVENT}`]);
    expect(adds() - removes()).toBe(1);
    const addsAtMount = adds();
    await mount({ ...host1 });
    expect(adds()).toBe(addsAtMount);
    const commit2 = vi.fn<FileDropHost["commitDocumentChangeWithPageFit"]>((update) => {
      host1.documentRef.current = update(host1.documentRef.current);
      return true;
    });
    const removesBefore = removes();
    await mount({ ...host1, commitDocumentChangeWithPageFit: commit2 });
    expect(native.subscriptions).toEqual([`listen ${DOCUMENT_FILE_DROP_EVENT}`, `listen ${DOCUMENT_FILE_DROP_MISSED_EVENT}`]);
    expect(adds()).toBe(addsAtMount + 1);
    expect(removes()).toBe(removesBefore + 1);
    expect(adds() - removes()).toBe(1);
    await nativeDrop(["C:\\Drops\\n.png"]);
    await eventually(() => expect(commit2).toHaveBeenCalledTimes(1));
    expect(host1.commitDocumentChangeWithPageFit).not.toHaveBeenCalled();
    await eventually(() => expect(host1.setTabStatus.mock.calls.at(-1)).toEqual(a("Inserted picture n.png")));
    await act(async () => root.unmount());
    expect(native.subscriptions.slice(-2)).toEqual([`unlisten ${DOCUMENT_FILE_DROP_EVENT}`, `unlisten ${DOCUMENT_FILE_DROP_MISSED_EVENT}`]);
    expect(adds() - removes()).toBe(0);
    // afterEach unmounts again: a fresh root keeps that a no-op.
    root = createRoot(container);
  });

  it("shows the missed-drop status, except while the close-tab question is open or the app is quitting", async () => {
    const { host } = fakeHost();
    native.desktop = true;
    await mount(host);
    const missed = async () => { await act(async () => { native.events.get(DOCUMENT_FILE_DROP_MISSED_EVENT)!(null); }); };
    const text = "No file was dropped. Try dropping it again.";
    await missed();
    expect(host.setStatus.mock.calls).toEqual([[text]]);
    host.closeTabPromptRef.current = {};
    await missed();
    expect(host.setStatus.mock.calls).toEqual([[text]]);
    host.closeTabPromptRef.current = undefined;
    host.quitInteractionRef.current = true;
    await missed();
    expect(host.setStatus.mock.calls).toEqual([[text]]);
  });
});
